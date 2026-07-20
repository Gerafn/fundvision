import requests
from requests.auth import HTTPDigestAuth, HTTPBasicAuth

ip = "10.20.4.213"
port = 8088
user = "admin"
pwd = "pro106233"

print(f"Testing NVR connection to {ip}:{port}...")

# Device Info
url_info = f"http://{ip}:{port}/ISAPI/System/deviceInfo"
try:
    res = requests.get(url_info, auth=HTTPDigestAuth(user, pwd), timeout=5)
    print(f"Device Info status: {res.status_code}")
    if res.status_code == 200:
        print("Device Info XML snippet:")
        print(res.text[:500])
    else:
        # Try basic
        res = requests.get(url_info, auth=HTTPBasicAuth(user, pwd), timeout=5)
        print(f"Device Info Basic Auth status: {res.status_code}")
        if res.status_code == 200:
            print(res.text[:500])
except Exception as e:
    print(f"Device Info failed: {e}")

# Channels
url_channels = f"http://{ip}:{port}/ISAPI/ContentMgmt/InputProxy/channels"
try:
    res = requests.get(url_channels, auth=HTTPDigestAuth(user, pwd), timeout=5)
    print(f"\nChannels status: {res.status_code}")
    if res.status_code == 200:
        print("Channels XML snippet:")
        print(res.text[:1000])
    else:
        res = requests.get(url_channels, auth=HTTPBasicAuth(user, pwd), timeout=5)
        print(f"Channels Basic Auth status: {res.status_code}")
        if res.status_code == 200:
            print(res.text[:1000])
except Exception as e:
    print(f"Channels failed: {e}")
