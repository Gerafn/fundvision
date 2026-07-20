import subprocess
import sys
import os

def get_venv_bin_dir():
    if sys.platform == "win32":
        return "Scripts"
    return "bin"

def setup_virtual_env():
    # If running inside Docker, skip venv setup
    if os.path.exists("/.dockerenv") or os.environ.get("DOCKER_CONTAINER") == "true":
        print("✓ Ambiente Docker detectado. Pulando setup de ambiente virtual (.venv).")
        return sys.executable, "uvicorn"

    venv_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".venv")
    venv_bin = get_venv_bin_dir()
    
    # Path to virtual environment python & pip executables
    python_exe = os.path.join(venv_dir, venv_bin, "python")
    if sys.platform == "win32":
        python_exe += ".exe"
        
    pip_exe = os.path.join(venv_dir, venv_bin, "pip")
    if sys.platform == "win32":
        pip_exe += ".exe"
        
    uvicorn_exe = os.path.join(venv_dir, venv_bin, "uvicorn")
    if sys.platform == "win32":
        uvicorn_exe += ".exe"
        
    print("=" * 60)
    print("Fundi Vision Camera Monitor - Inicializando Ambiente...")
    print("=" * 60)
    
    # 1. Create venv and install dependencies if it doesn't exist
    if not os.path.exists(venv_dir):
        print("Ambiente virtual não encontrado. Criando ambiente (.venv)...")
        try:
            subprocess.check_call([sys.executable, "-m", "venv", ".venv"])
            print("✓ Ambiente virtual criado com sucesso.")
        except Exception as e:
            print(f"❌ Erro ao criar ambiente virtual: {e}")
            sys.exit(1)
            
        print("Verificando e instalando dependências em .venv...")
        try:
            # Upgrade pip first to avoid warning
            subprocess.check_call([python_exe, "-m", "pip", "install", "--upgrade", "pip"], stdout=subprocess.DEVNULL)
            
            # Install requirements
            req_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "requirements.txt")
            subprocess.check_call([pip_exe, "install", "-r", req_file])
            print("✓ Dependências instaladas e prontas.")
        except Exception as e:
            print(f"❌ Erro ao instalar dependências no .venv: {e}")
            sys.exit(1)
    else:
        print("✓ Ambiente virtual (.venv) localizado. Pulando checagem de dependências.")
        
    return python_exe, uvicorn_exe
 
def run_server(python_exe, uvicorn_exe):
    # Get port from environment or fallback to 8000
    port = os.environ.get("PORT", "8000")
    
    print("\n" + "=" * 60)
    print("             FUNDI VISION - MONITOR DE CÂMERAS IP            ")
    print("=" * 60)
    print("Painel de Câmeras para 210+ canais (Múltiplos NVRs Hikvision)")
    print(f"\nIniciando o servidor local em: http://localhost:{port}")
    print("Pressione CTRL+C para encerrar o servidor.")
    print("=" * 60 + "\n")
    
    # Listen on 0.0.0.0 in docker to expose ports, else 127.0.0.1 (can be overridden by HOST env var)
    host = os.environ.get("HOST", "0.0.0.0" if (os.path.exists("/.dockerenv") or os.environ.get("DOCKER_CONTAINER") == "true") else "127.0.0.1")
    
    # Run uvicorn inside appropriate environment
    try:
        subprocess.run([
            uvicorn_exe, 
            "backend.main:app", 
            "--host", host, 
            "--port", port, 
            "--reload"
        ], cwd=os.path.dirname(os.path.abspath(__file__)))
    except KeyboardInterrupt:
        print("\nServidor Fundi Vision encerrado pelo usuário.")
    except Exception as e:
        print(f"\n❌ Erro ao iniciar o servidor: {e}")

if __name__ == "__main__":
    # Go to script directory
    script_dir = os.path.dirname(os.path.abspath(__file__))
    if script_dir:
        os.chdir(script_dir)
        
    # Setup venv and get executables
    python_exe, uvicorn_exe = setup_virtual_env()
    
    # Download go2rtc and video-rtc.js
    print("Verificando componentes de streaming (go2rtc)...")
    try:
        subprocess.check_call([python_exe, "backend/download_go2rtc.py"])
    except Exception as e:
        print(f"⚠️ Alerta: erro ao baixar componentes de streaming: {e}")
    
    # Start server in venv
    run_server(python_exe, uvicorn_exe)
