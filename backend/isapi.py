import requests
from requests.auth import HTTPDigestAuth, HTTPBasicAuth
import xml.etree.ElementTree as ET
import urllib3

# Disable insecure request warnings (if self-signed SSL is used)
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

class HikvisionISAPI:
    def __init__(self, ip, username, password, port=80, use_ssl=False):
        self.ip = ip
        self.username = username
        self.password = password
        self.port = port
        self.protocol = "https" if use_ssl else "http"
        self.base_url = f"{self.protocol}://{self.ip}:{self.port}"
        
        # Digest auth is default for Hikvision, fallback to Basic if digest fails
        self.auth = HTTPDigestAuth(username, password)
        self.timeout = 5  # seconds

    def _request(self, method, path, data=None, headers=None):
        url = f"{self.base_url}{path}"
        try:
            # First try Digest Auth
            response = requests.request(
                method, url, auth=self.auth, data=data, headers=headers, 
                timeout=self.timeout, verify=False
            )
            
            # If 401 Unauthorized, try Basic Auth
            if response.status_code == 401:
                basic_auth = HTTPBasicAuth(self.username, self.password)
                response = requests.request(
                    method, url, auth=basic_auth, data=data, headers=headers, 
                    timeout=self.timeout, verify=False
                )
                
            return response
        except requests.exceptions.RequestException as e:
            raise Exception(f"Connection failed: {str(e)}")

    def _parse_xml(self, content):
        import re
        try:
            content_str = content.decode('utf-8')
        except UnicodeDecodeError:
            content_str = content.decode('latin-1', errors='replace')
            
        content_str = re.sub(r'&(?!amp;|lt;|gt;|quot;|apos;)', '&amp;', content_str)
        return ET.fromstring(content_str.encode('utf-8'))

    def check_nvr_connection(self):
        """Checks if NVR is online and credentials are correct."""
        try:
            res = self._request("GET", "/ISAPI/System/deviceInfo")
            if res.status_code == 200:
                return True, "Connected successfully"
            elif res.status_code == 401:
                return False, "Authentication failed"
            else:
                return False, f"HTTP Error {res.status_code}"
        except Exception as e:
            return False, str(e)

    def get_channels_status(self):
        """
        Gets the online/offline status of all camera channels.
        Returns a dict mapping channel_id -> status (online/offline/unknown).
        """
        try:
            res = self._request("GET", "/ISAPI/ContentMgmt/InputProxy/channels/status")
            if res.status_code != 200:
                try:
                    is_online, _ = self.check_nvr_connection()
                    if is_online:
                        return {1: "online"}
                except Exception:
                    pass
                return {}

            root = self._parse_xml(res.content)
            # Register namespace if present
            ns = ""
            if "}" in root.tag:
                ns = root.tag.split("}")[0] + "}"
                
            channels_status = {}
            for channel in root.findall(f".//{ns}InputProxyChannelStatus"):
                chan_id_elem = channel.find(f"{ns}id")
                status_elem = channel.find(f"{ns}online")
                
                if chan_id_elem is not None and status_elem is not None:
                    chan_id = int(chan_id_elem.text)
                    is_online = status_elem.text.lower() == "true"
                    channels_status[chan_id] = "online" if is_online else "offline"
                    
            return channels_status
        except Exception as e:
            print(f"Error fetching channel status from NVR {self.ip}: {e}")
            return {}

    def get_cameras(self):
        """
        Fetches list of cameras connected to the NVR.
        Returns list of dicts with camera info.
        """
        try:
            res = self._request("GET", "/ISAPI/ContentMgmt/InputProxy/channels")
            if res.status_code != 200:
                is_online, _ = self.check_nvr_connection()
                if is_online:
                    name = "Câmera IP"
                    try:
                        dev_res = self._request("GET", "/ISAPI/System/deviceInfo")
                        if dev_res.status_code == 200:
                            dev_root = self._parse_xml(dev_res.content)
                            ns = ""
                            if "}" in dev_root.tag:
                                ns = dev_root.tag.split("}")[0] + "}"
                            model_elem = dev_root.find(f".//{ns}model")
                            if model_elem is not None and model_elem.text:
                                name = model_elem.text
                    except Exception as e:
                        print(f"Error parsing standalone camera model: {e}")
                    return [{
                        "channel": 1,
                        "name": name,
                        "ip": self.ip,
                        "status": "online"
                    }]
                return []

            root = self._parse_xml(res.content)
            ns = ""
            if "}" in root.tag:
                ns = root.tag.split("}")[0] + "}"
                
            # Fetch online status first to combine
            status_map = self.get_channels_status()
            
            cameras = []
            for channel in root.findall(f".//{ns}InputProxyChannel"):
                chan_id_elem = channel.find(f"{ns}id")
                name_elem = channel.find(f"{ns}name")
                
                # Check for IP address in children
                ip_elem = channel.find(f".//{ns}ipAddress")
                if ip_elem is None:
                    ip_elem = channel.find(f".//{ns}domainName") # alternative
                
                if chan_id_elem is not None:
                    chan_id = int(chan_id_elem.text)
                    name = name_elem.text if (name_elem is not None and name_elem.text) else f"Camera {chan_id:02d}"
                    ip = ip_elem.text if ip_elem is not None else "0.0.0.0"
                    
                    status = status_map.get(chan_id, "unknown")
                    
                    # Hikvision stream URLs usually follow this pattern for NVR:
                    # rtsp://user:pass@nvr_ip:554/Streaming/Channels/X01 (X = channel number, 01 = main stream, 02 = sub stream)
                    # We will return the relative path or template, or let the backend construct it.
                    cameras.append({
                        "channel": chan_id,
                        "name": name,
                        "ip": ip,
                        "status": status
                    })
            return cameras
        except Exception as e:
            print(f"Error fetching cameras from NVR {self.ip}: {e}")
            return []

    def get_camera_picture(self, channel):
        """
        Gets a JPEG snapshot for the given channel.
        Tries main stream (01) first, then sub stream (02).
        """
        try:
            # Try main stream
            chan_val = channel * 100 + 1
            res = self._request("GET", f"/ISAPI/Streaming/channels/{chan_val}/picture")
            if res.status_code == 200:
                return res.content
                
            # Fallback to sub stream
            chan_val_sub = channel * 100 + 2
            res = self._request("GET", f"/ISAPI/Streaming/channels/{chan_val_sub}/picture")
            if res.status_code == 200:
                return res.content
        except Exception as e:
            print(f"Error fetching snapshot for channel {channel} on NVR {self.ip}: {e}")
            
        return None
