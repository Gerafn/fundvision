import os
import asyncio
import threading
import time
import subprocess
import sys
import signal
import requests
import ipaddress
from datetime import datetime
from typing import List, Optional
from fastapi import FastAPI, BackgroundTasks, HTTPException, Depends, Response, WebSocket, WebSocketDisconnect, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel

try:
    from .database import get_db_connection, init_db, DB_PATH
    from .isapi import HikvisionISAPI
except ImportError:
    from database import get_db_connection, init_db, DB_PATH
    from isapi import HikvisionISAPI

go2rtc_process = None

SNAPSHOTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "snapshots")
os.makedirs(SNAPSHOTS_DIR, exist_ok=True)

def update_camera_status(cursor, camera_id: int, new_status: str):
    """Updates a camera's status and manages the offline_since timestamp intelligently."""
    now_iso = datetime.now().isoformat()
    
    # Query current status and offline_since
    cursor.execute("SELECT status, offline_since FROM cameras WHERE id = ?", (camera_id,))
    row = cursor.fetchone()
    if not row:
        return
        
    old_status, offline_since = row["status"], row["offline_since"]
    
    if new_status == "offline":
        # If transitioning to offline or if timestamp is missing, set offline_since
        if old_status != "offline" or not offline_since:
            offline_since = now_iso
    else:
        # If online, clear offline_since
        offline_since = None
        
    cursor.execute(
        "UPDATE cameras SET status = ?, last_checked = ?, offline_since = ? WHERE id = ?",
        (new_status, now_iso, offline_since, camera_id)
    )

def write_go2rtc_config():
    project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    config_path = os.path.join(project_root, "go2rtc.yaml")
    
    local_ip = "127.0.0.1"
    try:
        import socket
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        local_ip = s.getsockname()[0]
        s.close()
    except Exception:
        pass
        
    server_ip = os.environ.get("SERVER_IP", os.environ.get("PUBLIC_IP", local_ip))
        
    conn = get_db_connection()
    cursor = conn.cursor()
    streams_yaml = ""
    try:
        cursor.execute("SELECT id, stream_url FROM cameras WHERE status = 'online'")
        cams = cursor.fetchall()
        for cam in cams:
            cam_id = cam["id"]
            stream_url = cam["stream_url"]
            streams_yaml += f"  cam_{cam_id}:\n    - {stream_url}\n"
    except Exception as e:
        print(f"Erro ao ler banco para go2rtc config: {e}")
    finally:
        conn.close()
        
    yaml_content = "streams:\n"
    if streams_yaml:
        yaml_content += streams_yaml
    else:
        yaml_content += "  # Nenhuma câmera ativa\n"
        
    yaml_content += f"""
api:
  listen: ":1984"
  origin: "*"

rtsp:
  default_query: "mp4"
  timeout: 10

webrtc:
  listen: ":8555"
  candidates:
    - 127.0.0.1
    - {local_ip}
    - {server_ip}
    - stun:stun.l.google.com:19302
"""
    try:
        with open(config_path, "w") as f:
            f.write(yaml_content)
        print(f"✓ Configuração do go2rtc gravada em {config_path} (IP local: {local_ip})")
    except Exception as e:
        print(f"❌ Erro ao gravar go2rtc.yaml: {e}")

def start_go2rtc():
    global go2rtc_process
    project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    go2rtc_path = os.path.join(project_root, "backend", "bin", "go2rtc")
    
    if os.path.exists(go2rtc_path):
        write_go2rtc_config()
        print("Iniciando motor de streaming go2rtc...")
        try:
            # Run go2rtc in the background
            log_file = open(os.path.join(project_root, "backend", "go2rtc.log"), "w")
            go2rtc_process = subprocess.Popen(
                [go2rtc_path], 
                stdout=log_file, 
                stderr=subprocess.STDOUT,
                preexec_fn=os.setsid if sys.platform != "win32" else None
            )
            print("✓ Motor go2rtc iniciado.")
            register_go2rtc_streams()
        except Exception as e:
            print(f"❌ Erro ao iniciar go2rtc: {e}")
    else:
        print("⚠️ Binário go2rtc não encontrado em backend/bin/go2rtc. Pulando inicialização.")

def register_go2rtc_streams():
    def run():
        # Wait a bit for go2rtc to boot up completely
        time.sleep(2)
        conn = get_db_connection()
        cursor = conn.cursor()
        try:
            cursor.execute("SELECT id, stream_url FROM cameras WHERE status = 'online'")
            online_cams = cursor.fetchall()
            print(f"Registrando {len(online_cams)} câmeras online no go2rtc...")
            for cam in online_cams:
                cam_id = cam["id"]
                rtsp_url = cam["stream_url"]
                
                import urllib.parse
                encoded_rtsp_url = urllib.parse.quote_plus(rtsp_url)
                # Register in go2rtc via PUT
                url = f"http://127.0.0.1:1984/api/streams?name=cam_{cam_id}&src={encoded_rtsp_url}"
                try:
                    res = requests.put(url, timeout=2)
                    if res.status_code not in [200, 201]:
                        print(f"Erro ao registrar câmera {cam_id} no go2rtc: {res.status_code}")
                except Exception:
                    pass
        except Exception as e:
            print(f"Erro ao registrar streams no go2rtc: {e}")
        finally:
            conn.close()
            
    threading.Thread(target=run, daemon=True).start()

app = FastAPI(title="Fundi Vision Camera Monitor")

# Enable CORS for local development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Pydantic Schemas
class NVRCreate(BaseModel):
    name: str
    ip: str
    port: int = 80
    rtsp_port: int = 554
    username: str
    password: str
    company_id: Optional[int] = None

class NVRResponse(BaseModel):
    id: int
    name: str
    ip: str
    port: int
    rtsp_port: int
    status: str
    last_checked: Optional[str] = None
    company_id: Optional[int] = None
    company_name: Optional[str] = None

class CameraUpdate(BaseModel):
    name: str
    group_name: Optional[str] = None

class CameraResponse(BaseModel):
    id: int
    nvr_id: Optional[int] = None
    nvr_name: Optional[str] = None
    channel: int
    name: str
    ip: str
    status: str
    stream_url: str
    group_name: Optional[str] = None
    last_checked: Optional[str] = None
    offline_since: Optional[str] = None
    company_id: Optional[int] = None
    company_name: Optional[str] = None

class CameraStandaloneCreate(BaseModel):
    name: str
    ip: str
    stream_url: str
    group_name: Optional[str] = "Portarias & Acessos"
    company_id: Optional[int] = None

def get_user_permissions(cursor, user_id_str: Optional[str]):
    if not user_id_str:
        return "admin", None, None
    try:
        user_id = int(user_id_str)
    except ValueError:
        return "admin", None, None
    cursor.execute("SELECT role, company_id FROM users WHERE id = ?", (user_id,))
    user = cursor.fetchone()
    if not user:
        return "admin", None, None
    role = user["role"]
    company_id = user["company_id"]
    allowed_cams = None
    if role not in ("admin", "superuser"):
        cursor.execute("SELECT camera_id FROM user_camera_permissions WHERE user_id = ?", (user_id,))
        allowed_cams = [r["camera_id"] for r in cursor.fetchall()]
    return role, company_id, allowed_cams

class LoginRequest(BaseModel):
    username: str
    password: str

class UserCreate(BaseModel):
    username: str
    password: str
    role: str = "user"
    company_id: Optional[int] = None
    allowed_screens: Optional[str] = None
    camera_ids: Optional[List[int]] = None

class UserPasswordUpdate(BaseModel):
    password: str


class UserResponse(BaseModel):
    id: int
    username: str
    role: str
    allowed_screens: Optional[str] = None
    company_id: Optional[int] = None
    company_name: Optional[str] = None

class PermissionSaveRequest(BaseModel):
    allowed_screens: Optional[str] = None
    camera_ids: List[int]

# Background Task to check camera and NVR status
def refresh_all_status():
    print("Starting background status refresh...")
    conn = get_db_connection()
    cursor = conn.cursor()
    
    try:
        cursor.execute("SELECT * FROM nvrs")
        nvrs = cursor.fetchall()
        
        # Check if we are running in Simulator Mode (i.e. only mock NVRs exist)
        is_simulator = True
        for nvr in nvrs:
            if not nvr["ip"].startswith("192.168.1.1"): # Mock IPs: 10, 11, 12
                is_simulator = False
                break
                
        if is_simulator:
            # Simulated Status Refresh: randomly toggle a few camera statuses to show dynamic UI
            print("Running in Simulator Mode - simulating status updates...")
            cursor.execute("SELECT id, status, name FROM cameras")
            cameras = cursor.fetchall()
            
            # Select 1-2 random cameras to toggle status
            to_toggle = []
            if cameras:
                to_toggle = [cameras[i] for i in random_indices(len(cameras), 2)]
                
            for cam in cameras:
                current_status = cam["status"]
                new_status = current_status
                
                # Check if this camera is one we want to toggle
                for t_cam in to_toggle:
                    if t_cam["id"] == cam["id"]:
                        new_status = "offline" if current_status == "online" else "online"
                        print(f"Simulator: Toggled {cam['name']} from {current_status} to {new_status}")
                        
                update_camera_status(cursor, cam["id"], new_status)
            
            # Keep NVRs online in simulator
            cursor.execute("UPDATE nvrs SET status = 'online', last_checked = ?", (datetime.now().isoformat(),))
            
        else:
            # Real hardware checking
            for nvr in nvrs:
                print(f"Checking NVR {nvr['name']} ({nvr['ip']})...")
                client = HikvisionISAPI(nvr["ip"], nvr["username"], nvr["password"], nvr["port"])
                is_online, msg = client.check_nvr_connection()
                
                nvr_status = "online" if is_online else "offline"
                cursor.execute(
                    "UPDATE nvrs SET status = ?, last_checked = ? WHERE id = ?",
                    (nvr_status, datetime.now().isoformat(), nvr["id"])
                )
                
                if is_online:
                    # Get camera status from NVR
                    status_map = client.get_channels_status()
                    cursor.execute("SELECT id, channel, name FROM cameras WHERE nvr_id = ?", (nvr["id"],))
                    nvr_cameras = cursor.fetchall()
                    
                    for cam in nvr_cameras:
                        status = status_map.get(cam["channel"], "offline")
                        update_camera_status(cursor, cam["id"], status)
                else:
                    # If NVR is offline, update all its cameras to offline.
                    # For cameras that are transitioning to offline, set offline_since.
                    # For cameras that were already offline, keep their offline_since.
                    now_iso = datetime.now().isoformat()
                    cursor.execute(
                        "UPDATE cameras SET status = 'offline', last_checked = ?, offline_since = ? WHERE nvr_id = ? AND (status != 'offline' OR offline_since IS NULL)",
                        (now_iso, now_iso, nvr["id"])
                    )
                    cursor.execute(
                        "UPDATE cameras SET last_checked = ? WHERE nvr_id = ? AND status = 'offline' AND offline_since IS NOT NULL",
                        (now_iso, nvr["id"])
                    )
                    
            # Check standalone cameras (nvr_id IS NULL)
            cursor.execute("SELECT id, ip, stream_url FROM cameras WHERE nvr_id IS NULL")
            standalone_cameras = cursor.fetchall()
            for cam in standalone_cameras:
                ip_to_check = cam["ip"]
                port_to_check = 554
                
                url = cam["stream_url"] or ""
                if "@" in url:
                    try:
                        host_part = url.split("@")[1].split("/")[0]
                        if ":" in host_part:
                            ip_to_check, port_str = host_part.split(":")
                            port_to_check = int(port_str)
                        else:
                            ip_to_check = host_part
                    except Exception:
                        pass
                
                # Check TCP port connectivity
                is_connected = False
                import socket
                try:
                    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                    s.settimeout(0.25)
                    s.connect((ip_to_check, port_to_check))
                    s.close()
                    is_connected = True
                except Exception:
                    pass
                
                status = "online" if is_connected else "offline"
                update_camera_status(cursor, cam["id"], status)
                
        conn.commit()
        print("Background status refresh complete.")
        try:
            register_go2rtc_streams()
        except Exception:
            pass
    except Exception as e:
        print(f"Error during status refresh: {e}")
    finally:
        conn.close()

def random_indices(total, count):
    import random
    if total <= count:
        return list(range(total))
    return random.sample(range(total), count)

# Sync NVR cameras (Auto-Discovery)
def sync_nvr_cameras(nvr_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT * FROM nvrs WHERE id = ?", (nvr_id,))
        nvr = cursor.fetchone()
        if not nvr:
            return False
            
        # If mock NVR, do not make network calls
        if nvr["ip"] in ["192.168.1.10", "192.168.1.11", "192.168.1.12"]:
            print(f"Mock NVR {nvr['name']} sync requested. Mock cameras already populated.")
            return True
            
        print(f"Syncing cameras for NVR {nvr['name']} ({nvr['ip']})...")
        client = HikvisionISAPI(nvr["ip"], nvr["username"], nvr["password"], nvr["port"])
        discovered_cameras = client.get_cameras()
        
        if not discovered_cameras:
            print(f"No cameras discovered or NVR offline.")
            return False
            
        # Get existing cameras to avoid duplicate insertions
        cursor.execute("SELECT channel, id FROM cameras WHERE nvr_id = ?", (nvr_id,))
        existing_cams = {row["channel"]: row["id"] for row in cursor.fetchall()}
        
        for cam in discovered_cameras:
            channel = cam["channel"]
            name = cam["name"] or f"Camera {channel:02d}"
            ip = cam["ip"]
            status = cam["status"]
            import urllib.parse
            quoted_user = urllib.parse.quote_plus(nvr['username'])
            quoted_pass = urllib.parse.quote_plus(nvr['password'])
            stream_url = f"rtsp://{quoted_user}:{quoted_pass}@{nvr['ip']}:{nvr['rtsp_port']}/Streaming/Channels/{channel}02"
            
            # Simple automatic grouping based on channel numbers
            group = "Geral"
            if channel <= 8:
                group = "Acessos Principais"
            elif channel <= 16:
                group = "Área Interna"
            elif channel <= 32:
                group = "Área Externa"
                
            if channel in existing_cams:
                # Update existing camera
                cursor.execute(
                    "UPDATE cameras SET name = ?, ip = ?, status = ?, stream_url = ?, last_checked = ? WHERE id = ?",
                    (name, ip, status, stream_url, datetime.now().isoformat(), existing_cams[channel])
                )
            else:
                # Insert new camera
                cursor.execute(
                    """INSERT INTO cameras (nvr_id, channel, name, ip, status, stream_url, group_name, last_checked, company_id)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (nvr_id, channel, name, ip, status, stream_url, group, datetime.now().isoformat(), nvr['company_id'])
                )
        conn.commit()
        print(f"Synced {len(discovered_cameras)} cameras successfully for NVR {nvr['name']}.")
        register_go2rtc_streams()
        return True
    except Exception as e:
        print(f"Error syncing NVR cameras: {e}")
        return False
    finally:
        conn.close()

# Periodic task thread
def start_periodic_checks(interval=60):
    def run():
        while True:
            time.sleep(interval)
            try:
                refresh_all_status()
            except Exception as e:
                print(f"Error in periodic refresh: {e}")
                
    thread = threading.Thread(target=run, daemon=True)
    thread.start()

def migrate_existing_ports():
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("UPDATE nvrs SET rtsp_port = 7554 WHERE ip = '10.20.4.213' AND rtsp_port = 554")
        if cursor.rowcount > 0:
            print("✓ Migrada porta RTSP do NVR ciron para 7554 no banco de dados.")
            cursor.execute("SELECT id, stream_url FROM cameras WHERE nvr_id IN (SELECT id FROM nvrs WHERE ip = '10.20.4.213')")
            cameras = cursor.fetchall()
            for cam in cameras:
                cam_id = cam["id"]
                url = cam["stream_url"]
                if url and ":554/" in url:
                    new_url = url.replace(":554/", ":7554/")
                    cursor.execute("UPDATE cameras SET stream_url = ? WHERE id = ?", (new_url, cam_id))
            print("✓ URLs de transmissão das câmeras atualizadas para a porta 7554.")
        conn.commit()
    except Exception as e:
        print(f"Erro ao migrar portas: {e}")
    finally:
        conn.close()

@app.on_event("startup")
def startup_event():
    init_db()
    migrate_existing_ports()
    # Start go2rtc streaming server
    start_go2rtc()
    # Start periodic refresh every 45 seconds
    start_periodic_checks(45)

@app.on_event("shutdown")
def shutdown_event():
    global go2rtc_process
    if go2rtc_process:
        print("Encerrando motor de streaming go2rtc...")
        try:
            if sys.platform != "win32":
                import signal
                os.killpg(os.getpgid(go2rtc_process.pid), signal.SIGTERM)
            else:
                go2rtc_process.terminate()
            print("✓ Motor go2rtc encerrado.")
        except Exception as e:
            print(f"Erro ao encerrar go2rtc: {e}")

@app.websocket("/api/streams/ws")
async def websocket_proxy(websocket: WebSocket, src: str):
    await websocket.accept()
    go2rtc_ws_url = f"ws://127.0.0.1:1984/api/ws?src={src}"
    
    try:
        import websockets
        async with websockets.connect(go2rtc_ws_url) as go2rtc_ws:
            async def forward_to_client():
                try:
                    async for message in go2rtc_ws:
                        if isinstance(message, bytes):
                            await websocket.send_bytes(message)
                        else:
                            await websocket.send_text(message)
                except Exception:
                    pass

            async def forward_to_go2rtc():
                try:
                    while True:
                        data = await websocket.receive()
                        if "text" in data:
                            await go2rtc_ws.send(data["text"])
                        elif "bytes" in data:
                            await go2rtc_ws.send(data["bytes"])
                        elif data.get("type") == "websocket.disconnect":
                            break
                except Exception:
                    pass

            await asyncio.gather(forward_to_client(), forward_to_go2rtc())
            
    except Exception as e:
        print(f"Erro no proxy de websocket do go2rtc: {e}")
    finally:
        try:
            await websocket.close()
        except Exception:
            pass

# API Endpoints
@app.get("/api/streams/config")
def get_streams_config():
    """Returns go2rtc direct connection info for frontend optimization."""
    local_ip = "127.0.0.1"
    try:
        import socket
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        local_ip = s.getsockname()[0]
        s.close()
    except Exception:
        pass
    return {
        "go2rtc_host": local_ip,
        "go2rtc_port": 1984,
        "go2rtc_ws": f"ws://{local_ip}:1984/api/ws",
        "proxy_ws": f"ws://{local_ip}:8000/api/streams/ws",
        "webrtc_port": 8555
    }

@app.get("/api/status")
def get_global_status(x_user_id: Optional[str] = Header(None)):
    conn = get_db_connection()
    cursor = conn.cursor()
    
    role, user_company_id, allowed_cams = get_user_permissions(cursor, x_user_id)
    
    cam_filter = "WHERE 1=1"
    nvr_filter = "WHERE 1=1"
    cam_params = []
    nvr_params = []
    
    if role not in ("admin", "superuser"):
        if allowed_cams is not None and len(allowed_cams) > 0:
            placeholders = ",".join("?" for _ in allowed_cams)
            cam_filter += f" AND id IN ({placeholders})"
            cam_params.extend(allowed_cams)
        else:
            cam_filter += " AND 1=0"
        nvr_filter += " AND 1=0"
        
    cursor.execute(f"SELECT COUNT(*) FROM cameras {cam_filter}", cam_params)
    total_cameras = cursor.fetchone()[0]
    
    cursor.execute(f"SELECT COUNT(*) FROM cameras {cam_filter} AND status = 'online'", cam_params)
    online_cameras = cursor.fetchone()[0]
    
    offline_cameras = total_cameras - online_cameras
    
    cursor.execute(f"SELECT COUNT(*) FROM nvrs {nvr_filter}", nvr_params)
    total_nvrs = cursor.fetchone()[0]
    
    cursor.execute(f"SELECT COUNT(*) FROM nvrs {nvr_filter} AND status = 'online'", nvr_params)
    online_nvrs = cursor.fetchone()[0]
    
    alert_query = f"""
        SELECT c.id, c.name, c.ip, c.group_name, c.channel, c.last_checked, c.offline_since, c.nvr_id, n.name as nvr_name 
        FROM cameras c 
        LEFT JOIN nvrs n ON c.nvr_id = n.id 
        {cam_filter.replace('id IN', 'c.id IN').replace('company_id =', 'c.company_id =')} AND c.status = 'offline'
        ORDER BY c.offline_since DESC
    """
    cursor.execute(alert_query, cam_params)
    alerts = [dict(row) for row in cursor.fetchall()]
    
    conn.close()
    
    return {
        "total_cameras": total_cameras,
        "online_cameras": online_cameras,
        "offline_cameras": offline_cameras,
        "online_percentage": round((online_cameras / total_cameras * 100), 1) if total_cameras > 0 else 0,
        "total_nvrs": total_nvrs,
        "online_nvrs": online_nvrs,
        "alerts": alerts
    }

@app.post("/api/auth/login")
def login(req: LoginRequest):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT u.id, u.username, u.role, u.allowed_screens, u.company_id, c.name as company_name 
        FROM users u
        LEFT JOIN companies c ON u.company_id = c.id
        WHERE u.username = ? AND u.password = ?
    """, (req.username, req.password))
    row = cursor.fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=401, detail="Usuário ou senha incorretos")
    return dict(row)

@app.get("/api/companies")
def get_companies():
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM companies ORDER BY name")
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

@app.get("/api/users", response_model=List[UserResponse])
def get_users(x_user_id: Optional[str] = Header(None)):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT role, allowed_screens FROM users WHERE id = ?", (x_user_id,))
    user = cursor.fetchone()
    if not user:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
    role = user["role"]
    allowed_screens = (user["allowed_screens"] or "").split(",")
    if role not in ("admin", "superuser") and "users" not in allowed_screens:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
        
    cursor.execute("""
        SELECT u.id, u.username, u.role, u.allowed_screens, u.company_id, c.name as company_name 
        FROM users u 
        LEFT JOIN companies c ON u.company_id = c.id
        ORDER BY u.username
    """)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

@app.post("/api/users", response_model=UserResponse)
def create_user(user: UserCreate, x_user_id: Optional[str] = Header(None)):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT role, allowed_screens FROM users WHERE id = ?", (x_user_id,))
    u = cursor.fetchone()
    if not u:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
    role = u["role"]
    allowed_screens = (u["allowed_screens"] or "").split(",")
    if role not in ("admin", "superuser") and "users" not in allowed_screens:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
        
    try:
        cursor.execute("""
            INSERT INTO users (username, password, role, company_id, allowed_screens)
            VALUES (?, ?, ?, ?, ?)
        """, (user.username, user.password, user.role, user.company_id, user.allowed_screens))
        user_id = cursor.lastrowid
        
        if user.camera_ids is not None:
            for cam_id in user.camera_ids:
                cursor.execute(
                    "INSERT INTO user_camera_permissions (user_id, camera_id) VALUES (?, ?)",
                    (user_id, cam_id)
                )
        conn.commit()
        
        cursor.execute("""
            SELECT u.id, u.username, u.role, u.allowed_screens, u.company_id, c.name as company_name 
            FROM users u 
            LEFT JOIN companies c ON u.company_id = c.id
            WHERE u.id = ?
        """, (user_id,))
        row = cursor.fetchone()
        return dict(row)
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=400, detail=f"Erro ao criar usuário: {e}")
    finally:
        conn.close()

@app.delete("/api/users/{user_id}")
def delete_user(user_id: int, x_user_id: Optional[str] = Header(None)):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT role, allowed_screens FROM users WHERE id = ?", (x_user_id,))
    u = cursor.fetchone()
    if not u:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
    role = u["role"]
    allowed_screens = (u["allowed_screens"] or "").split(",")
    if role not in ("admin", "superuser") and "users" not in allowed_screens:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
        
    if user_id == int(x_user_id):
        conn.close()
        raise HTTPException(status_code=400, detail="Você não pode excluir o seu próprio usuário")
        
    cursor.execute("DELETE FROM users WHERE id = ?", (user_id,))
    conn.commit()
    conn.close()
    return {"message": "Usuário excluído com sucesso"}

@app.put("/api/users/{user_id}/password")
def update_user_password(user_id: int, payload: UserPasswordUpdate, x_user_id: Optional[str] = Header(None)):
    conn = get_db_connection()
    cursor = conn.cursor()
    
    cursor.execute("SELECT role, allowed_screens FROM users WHERE id = ?", (x_user_id,))
    u = cursor.fetchone()
    if not u:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
        
    role = u["role"]
    allowed_screens = (u["allowed_screens"] or "").split(",")
    # Either superadmin, or has 'users' screen permission (meaning they are an admin managing users)
    if role not in ("admin", "superuser") and "users" not in allowed_screens:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
        
    cursor.execute("UPDATE users SET password = ? WHERE id = ?", (payload.password, user_id))
    if cursor.rowcount == 0:
        conn.close()
        raise HTTPException(status_code=404, detail="Usuário não encontrado")
        
    conn.commit()
    conn.close()
    return {"message": "Senha atualizada com sucesso"}
@app.get("/api/users/{user_id}/permissions")
def get_user_permissions_route(user_id: int, x_user_id: Optional[str] = Header(None)):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT role, allowed_screens FROM users WHERE id = ?", (x_user_id,))
    u = cursor.fetchone()
    if not u:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
    role = u["role"]
    allowed_screens = (u["allowed_screens"] or "").split(",")
    if role not in ("admin", "superuser") and "users" not in allowed_screens:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
        
    cursor.execute("SELECT allowed_screens FROM users WHERE id = ?", (user_id,))
    target_user = cursor.fetchone()
    allowed_screens = target_user["allowed_screens"] if target_user else None
    
    cursor.execute("SELECT camera_id FROM user_camera_permissions WHERE user_id = ?", (user_id,))
    rows = cursor.fetchall()
    conn.close()
    return {
        "allowed_screens": allowed_screens,
        "camera_ids": [r["camera_id"] for r in rows]
    }

@app.post("/api/users/{user_id}/permissions")
def save_user_permissions_route(user_id: int, req: PermissionSaveRequest, x_user_id: Optional[str] = Header(None)):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT role, allowed_screens FROM users WHERE id = ?", (x_user_id,))
    u = cursor.fetchone()
    if not u:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
    role = u["role"]
    allowed_screens = (u["allowed_screens"] or "").split(",")
    if role not in ("admin", "superuser") and "users" not in allowed_screens:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
        
    try:
        if req.allowed_screens is not None:
            cursor.execute("UPDATE users SET allowed_screens = ? WHERE id = ?", (req.allowed_screens, user_id))
            
        cursor.execute("DELETE FROM user_camera_permissions WHERE user_id = ?", (user_id,))
        for cam_id in req.camera_ids:
            cursor.execute(
                "INSERT INTO user_camera_permissions (user_id, camera_id) VALUES (?, ?)",
                (user_id, cam_id)
            )
        conn.commit()
        return {"message": "Permissões salvas com sucesso"}
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=f"Erro ao salvar permissões: {e}")
    finally:
        conn.close()

@app.get("/api/nvrs", response_model=List[NVRResponse])
def get_nvrs():
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT n.id, n.name, n.ip, n.port, n.rtsp_port, n.status, n.last_checked, n.company_id, c.name as company_name FROM nvrs n LEFT JOIN companies c ON n.company_id = c.id")
    nvrs = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return nvrs

@app.post("/api/nvrs", response_model=NVRResponse)
def add_nvr(nvr: NVRCreate, background_tasks: BackgroundTasks):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        # Check connection
        client = HikvisionISAPI(nvr.ip, nvr.username, nvr.password, nvr.port)
        
        # If it's a simulated IP, skip network check
        is_online = False
        msg = "Simulator NVR"
        if nvr.ip in ["192.168.1.10", "192.168.1.11", "192.168.1.12"]:
            is_online = True
        else:
            is_online, msg = client.check_nvr_connection()
            
        status = "online" if is_online else "offline"
        
        cursor.execute(
            """INSERT INTO nvrs (name, ip, port, rtsp_port, username, password, status, last_checked, company_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (nvr.name, nvr.ip, nvr.port, nvr.rtsp_port, nvr.username, nvr.password, status, datetime.now().isoformat(), nvr.company_id)
        )
        nvr_id = cursor.lastrowid
        conn.commit()
        
        # Trigger background sync
        background_tasks.add_task(sync_nvr_cameras, nvr_id)
        
        return {
            "id": nvr_id,
            "name": nvr.name,
            "ip": nvr.ip,
            "port": nvr.port,
            "rtsp_port": nvr.rtsp_port,
            "status": status,
            "last_checked": datetime.now().isoformat()
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to add NVR: {str(e)}")
    finally:
        conn.close()

@app.get("/api/nvrs/{nvr_id}")
def get_nvr_details(nvr_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, name, ip, port, rtsp_port, username, password FROM nvrs WHERE id = ?", (nvr_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="NVR not found")
    return dict(row)

class NetworkScanRequest(BaseModel):
    start_ip: str
    end_ip: str
    port: int = 80
    username: str = "admin"
    password: str = ""

async def scan_single_ip(ip: str, port: int, username: str, password: str, semaphore: asyncio.Semaphore):
    async with semaphore:
        # Step 1: Check both HTTP Port and RTSP Port (554)
        http_open = False
        rtsp_open = False
        
        # Test HTTP Port
        try:
            conn_http = asyncio.open_connection(ip, port)
            reader_h, writer_h = await asyncio.wait_for(conn_http, timeout=0.2)
            writer_h.close()
            try:
                await writer_h.wait_closed()
            except Exception:
                pass
            http_open = True
        except Exception:
            pass
            
        # Test RTSP Port 554
        try:
            conn_rtsp = asyncio.open_connection(ip, 554)
            reader_r, writer_r = await asyncio.wait_for(conn_rtsp, timeout=0.2)
            writer_r.close()
            try:
                await writer_r.wait_closed()
            except Exception:
                pass
            rtsp_open = True
        except Exception:
            pass
            
        if not http_open and not rtsp_open:
            return None # Both closed, skip
            
        # If HTTP port is open, verify if it's a Hikvision ISAPI NVR/Camera
        if http_open:
            def check_device():
                client = HikvisionISAPI(ip, username, password, port)
                try:
                    is_online, msg = client.check_nvr_connection()
                    if is_online:
                        return {
                            "ip": ip,
                            "status": "online",
                            "model": "NVR Hikvision",
                            "message": "Acesso OK (Credenciais corretas)"
                        }
                    elif msg == "Authentication failed":
                        return {
                            "ip": ip,
                            "status": "unauthorized",
                            "model": "NVR Hikvision",
                            "message": "Senha incorreta ou requer credenciais"
                        }
                    else:
                        url = f"http://{ip}:{port}/ISAPI/System/deviceInfo"
                        r = requests.get(url, timeout=1.0, verify=False)
                        if r.status_code == 401:
                            return {
                                "ip": ip,
                                "status": "unauthorized",
                                "model": "NVR Hikvision",
                                "message": "Requer credenciais"
                            }
                except Exception:
                    pass
                
                # If HTTP is open but not ISAPI, and RTSP is open
                if rtsp_open:
                    return {
                        "ip": ip,
                        "status": "rtsp_detected",
                        "model": "Câmera RTSP (Ezviz / ONVIF)",
                        "message": "Porta RTSP (554) ativa. Pronto para stream."
                    }
                    
                return {
                    "ip": ip,
                    "status": "unknown",
                    "model": "Desconhecido",
                    "message": "Porta HTTP aberta (Não-Hikvision ou Sem Resposta)"
                }
            
            res = await asyncio.to_thread(check_device)
            if res:
                return res
                
        # If only RTSP port 554 is open
        if rtsp_open:
            return {
                "ip": ip,
                "status": "rtsp_detected",
                "model": "Câmera RTSP (Ezviz / ONVIF)",
                "message": "Porta RTSP (554) ativa. Pronto para stream."
            }
            
        return None

@app.post("/api/scan-network")
async def scan_network(req: NetworkScanRequest):
    try:
        start_ip = ipaddress.IPv4Address(req.start_ip)
        end_ip = ipaddress.IPv4Address(req.end_ip)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=f"IP inválido: {str(e)}")

    if start_ip > end_ip:
        raise HTTPException(status_code=400, detail="IP inicial não pode ser maior que o IP final.")

    num_ips = int(end_ip) - int(start_ip) + 1
    if num_ips > 256:
        raise HTTPException(status_code=400, detail="A faixa de IPs não pode ser maior que 256 endereços.")

    # Generate IP list
    ip_list = [str(ipaddress.IPv4Address(ip_int)) for ip_int in range(int(start_ip), int(end_ip) + 1)]
    
    # Run scan with concurrency limit of 80 to prevent descriptor exhausting
    semaphore = asyncio.Semaphore(80)
    
    tasks = [
        scan_single_ip(ip, req.port, req.username, req.password, semaphore)
        for ip in ip_list
    ]
    
    results = await asyncio.gather(*tasks)
    
    # Filter out None results (closed ports)
    active_devices = [r for r in results if r is not None]
    
    return active_devices

@app.put("/api/nvrs/{nvr_id}")
def update_nvr(nvr_id: int, nvr: NVRCreate, background_tasks: BackgroundTasks):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        client = HikvisionISAPI(nvr.ip, nvr.username, nvr.password, nvr.port)
        is_online = False
        if nvr.ip in ["192.168.1.10", "192.168.1.11", "192.168.1.12"]:
            is_online = True
        else:
            is_online, _ = client.check_nvr_connection()
            
        status = "online" if is_online else "offline"
        
        cursor.execute(
            """UPDATE nvrs 
               SET name = ?, ip = ?, port = ?, rtsp_port = ?, username = ?, password = ?, status = ?, last_checked = ?
               WHERE id = ?""",
            (nvr.name, nvr.ip, nvr.port, nvr.rtsp_port, nvr.username, nvr.password, status, datetime.now().isoformat(), nvr_id)
        )
        conn.commit()
        
        background_tasks.add_task(sync_nvr_cameras, nvr_id)
        
        return {"message": "NVR updated successfully"}
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to update NVR: {str(e)}")
    finally:
        conn.close()

@app.delete("/api/nvrs/{nvr_id}")
def delete_nvr(nvr_id: int):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM nvrs WHERE id = ?", (nvr_id,))
    cursor.execute("DELETE FROM cameras WHERE nvr_id = ?", (nvr_id,))
    conn.commit()
    conn.close()
    return {"message": "NVR and associated cameras deleted successfully"}

@app.post("/api/nvrs/{nvr_id}/sync")
def sync_nvr(nvr_id: int, background_tasks: BackgroundTasks):
    background_tasks.add_task(sync_nvr_cameras, nvr_id)
    return {"message": "Sync started in background"}

@app.get("/api/cameras", response_model=List[CameraResponse])
def get_cameras(
    group: Optional[str] = None, 
    status: Optional[str] = None,
    nvr_id: Optional[int] = None,
    company_id: Optional[int] = None,
    x_user_id: Optional[str] = Header(None)
):
    conn = get_db_connection()
    cursor = conn.cursor()
    
    role, user_company_id, allowed_cams = get_user_permissions(cursor, x_user_id)
    
    query = """
        SELECT c.*, n.name as nvr_name, co.name as company_name
        FROM cameras c 
        LEFT JOIN nvrs n ON c.nvr_id = n.id 
        LEFT JOIN companies co ON c.company_id = co.id
        WHERE 1=1
    """
    params = []
    
    if role not in ("admin", "superuser"):
        if allowed_cams is not None and len(allowed_cams) > 0:
            placeholders = ",".join("?" for _ in allowed_cams)
            query += f" AND c.id IN ({placeholders})"
            params.extend(allowed_cams)
        else:
            query += " AND 1=0"
        
    if group:
        query += " AND c.group_name = ?"
        params.append(group)
    if status:
        query += " AND c.status = ?"
        params.append(status)
    if nvr_id:
        query += " AND c.nvr_id = ?"
        params.append(nvr_id)
    if company_id:
        query += " AND c.company_id = ?"
        params.append(company_id)
        
    query += " ORDER BY c.group_name, c.name"
    
    cursor.execute(query, params)
    cameras = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return cameras

@app.post("/api/cameras/standalone", response_model=CameraResponse)
def create_standalone_camera(cam: CameraStandaloneCreate):
    conn = get_db_connection()
    cursor = conn.cursor()
    try:
        now_iso = datetime.now().isoformat()
        cursor.execute("""
            INSERT INTO cameras (nvr_id, channel, name, ip, status, stream_url, group_name, last_checked, company_id)
            VALUES (NULL, 1, ?, ?, 'unknown', ?, ?, ?, ?)
        """, (cam.name, cam.ip, cam.stream_url, cam.group_name, now_iso, cam.company_id))
        cam_id = cursor.lastrowid
        conn.commit()
        
        # Fetch inserted camera to return
        cursor.execute("""
            SELECT c.*, NULL as nvr_name, co.name as company_name
            FROM cameras c
            LEFT JOIN companies co ON c.company_id = co.id
            WHERE c.id = ?
        """, (cam_id,))
        row = cursor.fetchone()
        return dict(row)
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to create camera: {e}")
    finally:
        conn.close()

@app.put("/api/cameras/{cam_id}")
def update_camera(cam_id: int, camera_data: CameraUpdate):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        "UPDATE cameras SET name = ?, group_name = ? WHERE id = ?",
        (camera_data.name, camera_data.group_name, cam_id)
    )
    conn.commit()
    conn.close()
    return {"message": "Camera updated successfully"}

@app.post("/api/refresh-status")
def refresh_status(background_tasks: BackgroundTasks):
    background_tasks.add_task(refresh_all_status)
    return {"message": "Status refresh triggered"}

@app.get("/api/groups")
def get_camera_groups():
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT DISTINCT group_name FROM cameras WHERE group_name IS NOT NULL")
    groups = [row["group_name"] for row in cursor.fetchall()]
    conn.close()
    return groups

@app.get("/api/cameras/{cam_id}/snapshot")
def get_camera_snapshot(cam_id: int, x_user_id: Optional[str] = Header(None)):
    conn = get_db_connection()
    cursor = conn.cursor()
    
    role, user_company_id, allowed_cams = get_user_permissions(cursor, x_user_id)
    if role not in ("admin", "superuser") and (allowed_cams is None or cam_id not in allowed_cams):
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
        
    cursor.execute("""
        SELECT c.channel, c.nvr_id, c.stream_url, c.company_id, n.ip, n.port, n.username, n.password
        FROM cameras c
        LEFT JOIN nvrs n ON c.nvr_id = n.id
        WHERE c.id = ?
    """, (cam_id,))
    row = cursor.fetchone()
    conn.close()
    
    if not row:
        raise HTTPException(status_code=404, detail="Camera not found")
        
    # Check if standalone
    if not row["nvr_id"]:
        # Standalone camera snapshot extraction via FFmpeg
        import subprocess
        import tempfile
        
        try:
            subprocess.run(["ffmpeg", "-version"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        except Exception:
            raise HTTPException(status_code=502, detail="FFmpeg not installed on the system, cannot extract snapshot")
            
        stream_url = row["stream_url"]
        if not stream_url:
            raise HTTPException(status_code=404, detail="No stream URL defined for standalone camera")
            
        temp_file = tempfile.NamedTemporaryFile(suffix=".jpg", delete=False)
        temp_filepath = temp_file.name
        temp_file.close()
        
        try:
            cmd = [
                "ffmpeg",
                "-rtsp_transport", "tcp",
                "-y",
                "-i", stream_url,
                "-ss", "00:00:00.5",
                "-vframes", "1",
                "-f", "image2",
                "-v", "error",
                temp_filepath
            ]
            subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=5.0, check=True)
            
            with open(temp_filepath, "rb") as f:
                img_data = f.read()
                
            try:
                filepath = os.path.join(SNAPSHOTS_DIR, f"cam_{cam_id}.jpg")
                with open(filepath, "wb") as cache_f:
                    cache_f.write(img_data)
            except Exception as e:
                print(f"Error caching standalone snapshot for camera {cam_id}: {e}")
                
            return Response(content=img_data, media_type="image/jpeg")
        except subprocess.TimeoutExpired:
            raise HTTPException(status_code=504, detail="Timeout while connecting to RTSP stream via FFmpeg")
        except subprocess.CalledProcessError as e:
            err_msg = e.stderr.decode() if e.stderr else "Subprocess error"
            print(f"FFmpeg snapshot failed for camera {cam_id}: {err_msg}")
            raise HTTPException(status_code=502, detail=f"FFmpeg failed to fetch frame from RTSP stream")
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Internal error during snapshot capture: {e}")
        finally:
            if os.path.exists(temp_filepath):
                try:
                    os.unlink(temp_filepath)
                except Exception:
                    pass
                    
    # If simulated IP, return 404 to trigger frontend canvas simulation
    if row["ip"] in ["192.168.1.10", "192.168.1.11", "192.168.1.12"]:
        raise HTTPException(status_code=404, detail="Simulation camera has no physical snapshot")
        
    client = HikvisionISAPI(row["ip"], row["username"], row["password"], row["port"])
    img_data = client.get_camera_picture(row["channel"])
    
    if img_data:
        # Cache snapshot on successful physical retrieval
        try:
            filepath = os.path.join(SNAPSHOTS_DIR, f"cam_{cam_id}.jpg")
            with open(filepath, "wb") as f:
                f.write(img_data)
        except Exception as e:
            print(f"Error caching snapshot for camera {cam_id}: {e}")
            
        return Response(content=img_data, media_type="image/jpeg")
        
    raise HTTPException(status_code=502, detail="Failed to fetch image from NVR")

@app.get("/api/cameras/{cam_id}/reference")
def get_camera_reference(cam_id: int, x_user_id: Optional[str] = Header(None)):
    # Verify permission
    conn = get_db_connection()
    cursor = conn.cursor()
    role, user_company_id, allowed_cams = get_user_permissions(cursor, x_user_id)
    if role not in ("admin", "superuser") and (allowed_cams is None or cam_id not in allowed_cams):
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
        
    cursor.execute("SELECT company_id FROM cameras WHERE id = ?", (cam_id,))
    cam_row = cursor.fetchone()
    conn.close()
    
    # Check if we have a cached snapshot
    filepath = os.path.join(SNAPSHOTS_DIR, f"cam_{cam_id}.jpg")
    if os.path.exists(filepath):
        try:
            with open(filepath, "rb") as f:
                img_data = f.read()
            return Response(content=img_data, media_type="image/jpeg")
        except Exception as e:
            print(f"Error reading cached snapshot: {e}")
            
    # Fallback to fetching online NVR snapshot
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT status FROM cameras WHERE id = ?", (cam_id,))
    row = cursor.fetchone()
    conn.close()
    
    if row and row["status"] == "online":
        try:
            res = get_camera_snapshot(cam_id, x_user_id)
            return res
        except Exception:
            pass
            
    raise HTTPException(status_code=404, detail="No reference snapshot available for this camera")

# Serve index.html with cache disabling headers
from fastapi.responses import HTMLResponse

frontend_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend")

@app.get("/", response_class=HTMLResponse)
def read_index():
    index_path = os.path.join(frontend_dir, "index.html")
    if os.path.exists(index_path):
        with open(index_path, "r", encoding="utf-8") as f:
            content = f.read()
        response = HTMLResponse(content=content)
        # Prevent browser caching of index.html
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
        return response
    return HTMLResponse(content="<h1>Frontend files not found</h1>", status_code=404)

if os.path.exists(frontend_dir):
    app.mount("/js", StaticFiles(directory=os.path.join(frontend_dir, "js")), name="js")
    app.mount("/css", StaticFiles(directory=os.path.join(frontend_dir, "css")), name="css")


