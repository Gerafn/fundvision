import os
import sys
import zipfile
import urllib.request
import platform

def download_go2rtc():
    project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    bin_dir = os.path.join(project_root, "backend", "bin")
    os.makedirs(bin_dir, exist_ok=True)
    
    go2rtc_filename = "go2rtc"
    if sys.platform == "win32":
        go2rtc_filename += ".exe"
        
    go2rtc_path = os.path.join(bin_dir, go2rtc_filename)
    
    # 1. Download go2rtc binary
    if not os.path.exists(go2rtc_path):
        system = platform.system().lower()
        machine = platform.machine().lower()
        
        print(f"Detectando plataforma: {system} ({machine})")
        
        is_zip = True
        if system == "darwin":
            if "arm" in machine or "aarch" in machine:
                url = "https://github.com/AlexxIT/go2rtc/releases/download/v1.9.14/go2rtc_mac_arm64.zip"
            else:
                url = "https://github.com/AlexxIT/go2rtc/releases/download/v1.9.14/go2rtc_mac_amd64.zip"
        elif system == "windows":
            url = "https://github.com/AlexxIT/go2rtc/releases/download/v1.9.14/go2rtc_win64.zip"
        else:  # Assume Linux / Posix
            is_zip = False
            if "arm" in machine or "aarch" in machine:
                url = "https://github.com/AlexxIT/go2rtc/releases/download/v1.9.14/go2rtc_linux_arm64"
            else:
                url = "https://github.com/AlexxIT/go2rtc/releases/download/v1.9.14/go2rtc_linux_amd64"
                
        print(f"Baixando motor de streaming go2rtc para {system}...")
        zip_path = os.path.join(bin_dir, "go2rtc.zip")
        
        try:
            if is_zip:
                # Download zip
                urllib.request.urlretrieve(url, zip_path)
                
                # Extract zip
                print("Extraindo binário...")
                with zipfile.ZipFile(zip_path, 'r') as zip_ref:
                    for file_name in zip_ref.namelist():
                        if "go2rtc" in file_name:
                            data = zip_ref.read(file_name)
                            with open(go2rtc_path, "wb") as f:
                                f.write(data)
                os.remove(zip_path)
            else:
                # Direct download for Linux raw binary
                urllib.request.urlretrieve(url, go2rtc_path)
                
            # Make executable
            os.chmod(go2rtc_path, 0o755)
            print(f"✓ Motor go2rtc baixado e configurado com sucesso em {go2rtc_path}")
        except Exception as e:
            print(f"❌ Erro ao baixar go2rtc: {e}")
            return False
    else:
        print("✓ Motor go2rtc já instalado.")
        
    # 2. Download video-rtc.js frontend library
    js_dir = os.path.join(project_root, "frontend", "js")
    os.makedirs(js_dir, exist_ok=True)
    video_rtc_js = os.path.join(js_dir, "video-rtc.js")
    
    if not os.path.exists(video_rtc_js):
        print("Baixando biblioteca video-rtc.js para o frontend...")
        js_url = "https://raw.githubusercontent.com/AlexxIT/go2rtc/master/www/video-rtc.js"
        try:
            urllib.request.urlretrieve(js_url, video_rtc_js)
            print("✓ Biblioteca video-rtc.js instalada com sucesso em frontend/js/video-rtc.js")
        except Exception as e:
            print(f"❌ Erro ao baixar video-rtc.js: {e}")
            return False
    else:
        print("✓ Biblioteca video-rtc.js já instalada.")
        
    return True

if __name__ == "__main__":
    download_go2rtc()
