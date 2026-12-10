#!/usr/bin/env python3
"""يسوي جودات لفيديوات الإعلانات (240/360/480/720) بصوت، ويكتب v/index.json.
الفيديو الأصلي محفوظ بقناة التلي؛ نجيبه من سيرفرنا (chatx?tvs=) أو من صفحة التلي العامة إذا كان كبير.
ما يحتاج أي رمز سري: يستخدم المفتاح العام الموجود أصلاً بالتطبيق."""
import json, os, re, subprocess, sys, tempfile, time, urllib.request, urllib.parse

INDEX_HTML, OUT = sys.argv[1], sys.argv[2]
html = open(INDEX_HTML, encoding="utf-8").read()
SUPA = re.search(r'SUPABASE_URL\s*=\s*"([^"]+)"', html).group(1)
KEY = re.search(r'SUPABASE_KEY\s*=\s*"([^"]+)"', html).group(1)
HEIGHTS = [240, 360, 480, 720]
CRF = {240: 30, 360: 28, 480: 26, 720: 24}
ABR = {240: "64k", 360: "80k", 480: "96k", 720: "128k"}
TVRE = re.compile(r"t\.me/(?:c/)?([A-Za-z0-9_]{3,64})/(\d{1,9})")
MAX_RUN = 30 * 60
t0 = time.time()

def get(url, headers=None, timeout=60):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()

idx_path = os.path.join(OUT, "v", "index.json")
os.makedirs(os.path.dirname(idx_path), exist_ok=True)
index = json.load(open(idx_path)) if os.path.exists(idx_path) else {}

rows = json.loads(get(f"{SUPA}/rest/v1/announcements?select=id,files&files=not.is.null&order=created_at.desc&limit=300",
                      {"apikey": KEY, "Authorization": f"Bearer {KEY}"}))
srcs = []
for a in rows:
    for f in a.get("files") or []:
        if not isinstance(f, dict) or f.get("k") != "video": continue
        for u in [f.get("url")] + [q.get("url") for q in (f.get("q") or []) if isinstance(q, dict)][:0]:
            m = TVRE.search(u or "")
            if m: srcs.append(f"{m.group(1)}/{m.group(2)}")
srcs = list(dict.fromkeys(srcs))
print("videos:", len(srcs), "done:", len(index))

def probe(path):
    try:
        out = subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", path], capture_output=True, text=True, timeout=60).stdout
        j = json.loads(out); vs = [s for s in j.get("streams", []) if s.get("codec_type") == "video"]
        if not vs: return None
        v = vs[0]; w, h = int(v.get("width") or 0), int(v.get("height") or 0)
        rot = 0
        for sd in v.get("side_data_list", []) or []:
            if "rotation" in sd: rot = abs(int(sd["rotation"]))
        if str((v.get("tags") or {}).get("rotate", "0")) in ("90", "270"): rot = 90
        if rot in (90, 270): w, h = h, w
        return {"w": w, "h": h, "dur": float(j.get("format", {}).get("duration") or 0), "audio": any(s.get("codec_type") == "audio" for s in j.get("streams", []))}
    except Exception as e:
        print("probe fail", e); return None

def fetch(src, dst):
    url = f"{SUPA}/functions/v1/chatx?tvs={urllib.parse.quote(src, safe='')}&forceFunctionRegion=ap-southeast-2"
    try:
        subprocess.run(["curl", "-sSL", "--fail", "--max-time", "600", "-o", dst, url], check=True)
        if probe(dst): return True
    except Exception as e:
        print("server fetch fail", src, e)
    try:  # كبير (> 20MB): من صفحة التلي العامة
        subprocess.run(["yt-dlp", "-q", "-o", dst, "--force-overwrites", f"https://t.me/{src}?single"], check=True, timeout=900)
        return bool(probe(dst))
    except Exception as e:
        print("yt-dlp fail", src, e); return False

for src in srcs:
    if time.time() - t0 > MAX_RUN: print("time limit"); break
    key = src.replace("/", "_")
    if key in index and index[key].get("q"): continue
    with tempfile.TemporaryDirectory() as td:
        s = os.path.join(td, "src")
        if not fetch(src, s):
            index[key] = {"err": "fetch", "at": int(time.time())}; continue
        p = probe(s); short = min(p["w"], p["h"]) or 720
        outdir = os.path.join(OUT, "v", key); os.makedirs(outdir, exist_ok=True)
        done = []
        for H in [x for x in HEIGHTS if x <= max(short, 240)]:
            dst = os.path.join(outdir, f"{H}.mp4")
            portrait = p["w"] < p["h"]
            vf = f"scale={H}:-2" if portrait else f"scale=-2:{H}"
            cmd = ["ffmpeg", "-v", "error", "-y", "-i", s, "-map", "0:v:0", "-map", "0:a:0?", "-vf", vf + ",format=yuv420p",
                   "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-crf", str(CRF[H]), "-maxrate", f"{H * 5}k", "-bufsize", f"{H * 10}k",
                   "-c:a", "aac", "-b:a", ABR[H], "-ac", "2", "-movflags", "+faststart", dst]
            r = subprocess.run(cmd, capture_output=True, text=True)
            if r.returncode == 0 and os.path.getsize(dst) > 1000:
                done.append({"h": H, "size": os.path.getsize(dst)})
            else:
                print("ffmpeg fail", src, H, r.stderr[-400:])
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "0.5", "-i", s, "-frames:v", "1", "-vf", "scale='min(480,iw)':-2", os.path.join(outdir, "poster.jpg")])
        index[key] = {"q": done, "dur": round(p["dur"], 1), "w": p["w"], "h": p["h"], "audio": p["audio"], "poster": os.path.exists(os.path.join(outdir, "poster.jpg")), "at": int(time.time())}
        print("ok", src, [d["h"] for d in done], "audio" if p["audio"] else "NO AUDIO")
        json.dump(index, open(idx_path, "w"), ensure_ascii=False, indent=0)

json.dump(index, open(idx_path, "w"), ensure_ascii=False, indent=0)
