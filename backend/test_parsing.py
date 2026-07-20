from isapi import HikvisionISAPI

ip = "10.20.4.213"
port = 8088
user = "admin"
pwd = "pro106233"

client = HikvisionISAPI(ip, user, pwd, port)
print("Testing check_nvr_connection...")
print(client.check_nvr_connection())

print("\nTesting get_channels_status...")
status = client.get_channels_status()
print(f"Status count: {len(status)}")
print(status)

print("\nTesting get_cameras...")
cameras = client.get_cameras()
print(f"Cameras found: {len(cameras)}")
for cam in cameras:
    print(cam)
