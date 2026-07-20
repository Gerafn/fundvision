import re

with open('backend/main.py', 'r') as f:
    content = f.read()

nvrs_endpoints_pattern = re.compile(
    r'cursor\.execute\("SELECT role FROM users WHERE id = \?", \(x_user_id,\)\)\s+u = cursor\.fetchone\(\)\s+if not u or u\["role"\] not in \("admin", "superuser"\):\s+conn\.close\(\)\s+raise HTTPException\(status_code=403, detail="Acesso negado"\)'
)

nvrs_replacement = """cursor.execute("SELECT role, allowed_screens FROM users WHERE id = ?", (x_user_id,))
    u = cursor.fetchone()
    if not u:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")
    role = u["role"]
    allowed_screens = (u["allowed_screens"] or "").split(",")
    if role not in ("admin", "superuser") and "nvrs" not in allowed_screens:
        conn.close()
        raise HTTPException(status_code=403, detail="Acesso negado")"""

# Any remaining occurrences (for companies, scanners, etc) should just check role for now or require "admin" screen? The prompt was about replacing role generally. Let's just do it for endpoints that manage NVRs. Let's replace the whole content by doing a search and replace for each endpoint manually if there are others.

