import requests
from requests.auth import HTTPDigestAuth, HTTPBasicAuth

ip = "10.20.4.213"
port = 8088
user = "admin"
pwd = "pro106233"

# Try channel 101 or 102 (Channel 1 main/sub stream)
# Let's test channel 102 (sub stream) first as it is lighter, or 101 (main stream)
channels_to_test = ["101", "102", "110", "120"]

for chan in channels_to_test:
    url = f"http://{ip}:{port}/ISAPI/Streaming/channels/{chan}/picture"
    print(f"Testing snapshot for channel {chan} at {url}...")
    try:
        res = requests.get(url, auth=HTTPDigestAuth(user, pwd), timeout=5)
        print(f"Digest status: {res.status_code}, content-type: {res.headers.get('Content-Type')}")
        if res.status_code == 200:
            print(f"✓ Success! Received JPEG snapshot of size {len(res.content)} bytes.")
            # Save it to check if it's correct
            with open(f"backend/snapshot_{chan}.jpg", "wb") as f:
                f.write(res.content)
            break
        else:
            res = requests.get(url, auth=HTTPBasicAuth(user, pwd), timeout=5)
            print(f"Basic status: {res.status_code}, content-type: {res.headers.get('Content-Type')}")
            if res.status_code == 200:
                print(f"✓ Success! Received JPEG snapshot of size {len(res.content)} bytes.")
                with open(f"backend/snapshot_{chan}.jpg", "wb") as f:
                    f.write(res.content)
                break
    except Exception as e:
        print(f"Failed for channel {chan}: {e}")
