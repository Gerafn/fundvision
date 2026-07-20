import sqlite3
import os
import random
from datetime import datetime

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "cameras.db")

def get_db_connection():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    conn = get_db_connection()
    cursor = conn.cursor()
    
    # Create Companies table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS companies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL
    )
    """)
    
    # Create NVRs table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS nvrs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        ip TEXT NOT NULL,
        port INTEGER DEFAULT 80,
        rtsp_port INTEGER DEFAULT 554,
        username TEXT NOT NULL,
        password TEXT NOT NULL,
        status TEXT DEFAULT 'unknown',
        last_checked TEXT,
        company_id INTEGER,
        FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL
    )
    """)
    
    # Defensive migration: add rtsp_port and company_id columns to existing nvrs table
    try:
        cursor.execute("ALTER TABLE nvrs ADD COLUMN rtsp_port INTEGER DEFAULT 554")
    except sqlite3.OperationalError:
        pass
    try:
        cursor.execute("ALTER TABLE nvrs ADD COLUMN company_id INTEGER")
    except sqlite3.OperationalError:
        pass
    
    # Create Cameras table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS cameras (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nvr_id INTEGER,
        channel INTEGER NOT NULL,
        name TEXT NOT NULL,
        ip TEXT,
        status TEXT DEFAULT 'unknown',
        stream_url TEXT,
        group_name TEXT,
        last_checked TEXT,
        offline_since TEXT,
        company_id INTEGER,
        FOREIGN KEY (nvr_id) REFERENCES nvrs (id) ON DELETE CASCADE,
        FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL
    )
    """)
    
    # Defensive migrations for cameras table
    try:
        cursor.execute("ALTER TABLE cameras ADD COLUMN offline_since TEXT")
    except sqlite3.OperationalError:
        pass
    try:
        cursor.execute("ALTER TABLE cameras ADD COLUMN company_id INTEGER")
    except sqlite3.OperationalError:
        pass

    # Create Users table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        role TEXT NOT NULL,
        allowed_screens TEXT,
        company_id INTEGER,
        FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL
    )
    """)
    
    try:
        cursor.execute("ALTER TABLE users ADD COLUMN allowed_screens TEXT")
        # Migrate existing users: admin/superuser get all screens, operator/director get only grid
        cursor.execute("UPDATE users SET allowed_screens = 'dashboard,grid,nvrs,scanner,users' WHERE role IN ('superuser', 'admin')")
        cursor.execute("UPDATE users SET allowed_screens = 'grid' WHERE role IN ('operator', 'director')")
    except sqlite3.OperationalError:
        pass

    # Create User Camera Permissions table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS user_camera_permissions (
        user_id INTEGER NOT NULL,
        camera_id INTEGER NOT NULL,
        PRIMARY KEY (user_id, camera_id),
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        FOREIGN KEY (camera_id) REFERENCES cameras (id) ON DELETE CASCADE
    )
    """)
    
    conn.commit()
    
    # Seed companies first
    cursor.execute("SELECT COUNT(*) FROM companies")
    if cursor.fetchone()[0] == 0:
        cursor.execute("INSERT INTO companies (name) VALUES ('Fundimisa')")
        cursor.execute("INSERT INTO companies (name) VALUES ('Ciron')")
        cursor.execute("INSERT INTO companies (name) VALUES ('Elyte')")
        conn.commit()

    # Seed admin user as superuser and support user as admin
    cursor.execute("SELECT COUNT(*) FROM users")
    if cursor.fetchone()[0] == 0:
        cursor.execute("INSERT INTO users (username, password, role) VALUES ('admin', 'admin', 'superuser')")
        cursor.execute("INSERT INTO users (username, password, role) VALUES ('suporte', 'suporte', 'admin')")
        conn.commit()
        
    # Do not seed mock data, keep application clean for production setup
    # cursor.execute("SELECT COUNT(*) FROM nvrs")
    # if cursor.fetchone()[0] == 0:
    #     seed_mock_data(conn)
        
    conn.close()

def seed_mock_data(conn):
    cursor = conn.cursor()
    
    # Fetch companies to map
    cursor.execute("SELECT id, name FROM companies")
    companies = cursor.fetchall()
    company_ids = [c["id"] for c in companies]
    
    # Ensure we have at least 3 companies
    if len(company_ids) < 3:
        return
        
    # Seed 3 Mock NVRs (one for each company)
    nvrs_data = [
        ("NVR Portaria & Entrada", "192.168.1.10", 80, "admin", "hik12345", company_ids[0]),
        ("NVR Galpão Logística", "192.168.1.11", 80, "admin", "log12345", company_ids[1]),
        ("NVR Escritório Central", "192.168.1.12", 80, "admin", "adm12345", company_ids[2])
    ]
    
    nvr_ids = []
    nvr_company_map = {}
    for name, ip, port, user, pwd, comp_id in nvrs_data:
        cursor.execute(
            "INSERT INTO nvrs (name, ip, port, username, password, status, last_checked, company_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (name, ip, port, user, pwd, "online", datetime.now().isoformat(), comp_id)
        )
        nvr_id = cursor.lastrowid
        nvr_ids.append(nvr_id)
        nvr_company_map[nvr_id] = comp_id
        
    # Seed 210 Cameras
    groups = [
        ("Portarias & Acessos", 20),
        ("Estacionamento", 30),
        ("Galpão Principal", 80),
        ("Escritório & Corredores", 50),
        ("Perímetro Externo", 30)
    ]
    
    camera_count = 0
    channel_counters = {nvr_id: 1 for nvr_id in nvr_ids}
    
    for group_name, count in groups:
        for i in range(1, count + 1):
            camera_count += 1
            # Distribute among NVRs
            nvr_index = camera_count % len(nvr_ids)
            nvr_id = nvr_ids[nvr_index]
            chan = channel_counters[nvr_id]
            channel_counters[nvr_id] += 1
            comp_id = nvr_company_map[nvr_id]
            
            # Name of the camera
            cam_name = f"Cam - {group_name} {i:02d}"
            # Simulated Camera IP
            ip_octet = 20 + (camera_count % 200)
            cam_ip = f"192.168.2.{ip_octet}"
            
            # Set a few cameras offline to make dashboard realistic (approx 4% offline)
            status = "online"
            if camera_count in [12, 45, 87, 120, 154, 189]:
                status = "offline"
                
            # RTSP Stream URL format (standard Hikvision RTSP url through NVR)
            stream_url = f"rtsp://admin:password@192.168.1.{10 + nvr_index}:554/Streaming/Channels/{chan}02"
            
            cursor.execute(
                """INSERT INTO cameras (nvr_id, channel, name, ip, status, stream_url, group_name, last_checked, company_id) 
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (nvr_id, chan, cam_name, cam_ip, status, stream_url, group_name, datetime.now().isoformat(), comp_id)
            )
            
    conn.commit()

init_db()
