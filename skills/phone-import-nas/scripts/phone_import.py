#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""手机照片导入 Synology Photos 共享空间（家里 NAS 的「地名平铺」规则）。

在 NAS 上运行（python3 + exiv2）。把一批手机媒体（已落在 NAS 上的来源目录，
例如 Synology 移动备份的 MobileBackup/ALN-AL00/DCIM、adb pull 出来的 DCIM+Pictures、
或 U 盘拷进 /volume1/backup/phonemig/incoming）按下面的规则归入 /volume1/photo：

  有 GPS  ->  /volume1/photo/<地名>/<原文件名>           地名由库内已有照片的 GPS 就近推断
  无 GPS  ->  /volume1/photo/手机杂项/<手机来源目录>/<原文件名>
  截图    ->  不导入，只写清单
  重复内容 -> 跳过（与库内已有文件按 sha256 比对）

不重命名、不覆盖同名不同内容的文件（自动加 _1/_2 后缀），默认只复制不删源，
生成 manifest.csv + rollback.sh + report.md，可完整回溯。
"""

import argparse
import csv
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timedelta, timezone

VERSION = "1.0.0"

MEDIA_EXT = {
    ".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp", ".gif", ".bmp",
    ".tif", ".tiff", ".mp4", ".mov", ".3gp", ".m4v", ".mts",
}
VIDEO_EXT = {".mp4", ".mov", ".3gp", ".m4v", ".mts"}
IMAGE_EXT = MEDIA_EXT - VIDEO_EXT

# 视为「地名」的根目录文件夹。新增旅行地时改这里，或用 --regions-file / --region-map。
DEFAULT_REGIONS = [
    "浙江", "上海", "北京", "吉林", "四川", "广东", "江苏", "福建",
    "香港", "黑龙江", "日本", "澳大利亚", "越南",
    "新疆", "泰国", "苏州", "重庆", "黄山游",
]

DEFAULT_PHOTO_ROOT = "/volume1/photo"
DEFAULT_STATE_DIR = "/volume1/backup/phonemig"
DEFAULT_MAX_KM = 30.0
PHONE_MARKERS = ("DCIM", "Pictures")
SCREENSHOT_MARKERS = ("/Screenshots/", "/screenshots/", "/Screenshot/", "/截图/")

EXIF_EPOCH_MP4 = 2082844800  # 1904-01-01 到 1970-01-01 的秒数

GPS_RE_LATLON = re.compile(r"([+-]\d{1,3}(?:\.\d+)?)\s*([+-]\d{1,3}(?:\.\d+)?)")
TIME_RE_FILE = re.compile(r"(?:IMG|VID|PXL|MVIMG)[_-]?(\d{8})[_-]?(\d{6})")


def log(msg):
    sys.stderr.write(msg + "\n")
    sys.stderr.flush()


def parse_iso(s):
    try:
        return datetime.strptime(s, "%Y:%m:%d %H:%M:%S")
    except Exception:
        return None


def rational_to_float(s):
    """exiv2 有理数输出：'30/1 14/1 473675/10000' -> 度。"""
    try:
        parts = s.strip().split()
        if len(parts) == 1:
            if "/" in parts[0]:
                n, d = parts[0].split("/")
                return float(n) / float(d) if float(d) else 0.0
            return float(parts[0])
        deg = 0.0
        for i, p in enumerate(parts[:3]):
            n, d = (p.split("/") + ["1"])[:2]
            deg += (float(n) / float(d) if float(d) else 0.0) / (60.0 ** i)
        return deg
    except Exception:
        return None


def exiv2_tags(path, tags):
    """读 exiv2 标签，返回 {tag: 原值字符串}。exiv2 缺失/不可读时返回 {}。"""
    cmd = ["exiv2", "-Pkv"]
    for t in tags:
        cmd += ["-g", t]
    cmd.append(path)
    try:
        p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    except FileNotFoundError:
        return {}
    if not p.stdout:
        return {}
    out = {}
    for line in p.stdout.decode("utf-8", "replace").splitlines():
        line = line.strip()
        if not line or " " not in line:
            continue
        key, val = line.split(None, 1)
        out[key] = val.strip()
    return out


def jpeg_exif_fallback(path):
    """exiv2 不可用时的最小 JPEG EXIF 解析（只取时间 + GPS）。"""
    try:
        with open(path, "rb") as f:
            head = f.read(2)
            if head != b"\xff\xd8":
                return {}
            while True:
                marker = f.read(2)
                if len(marker) < 2 or marker[0] != 0xFF:
                    return {}
                m = marker[1]
                if m in (0xD8, 0xD9):
                    continue
                ln = int.from_bytes(f.read(2), "big")
                seg = f.read(ln - 2)
                if m == 0xE1 and seg[:6] == b"Exif\x00\x00":
                    return _parse_tiff(seg[6:])
                if m == 0xDA:
                    return {}
    except Exception:
        return {}


def _parse_tiff(t):
    if len(t) < 8:
        return {}
    bo = "<" if t[:2] == b"II" else ">"

    def unpack(fmt, off):
        sz = {"H": 2, "I": 4}[fmt]
        return int.from_bytes(t[off:off + sz], "big" if bo == ">" else "little")

    def ifd(off):
        n = int.from_bytes(t[off:off + 2], "big" if bo == ">" else "little")
        out = {}
        for k in range(n):
            e = off + 2 + k * 12
            if e + 12 > len(t):
                break
            tag = int.from_bytes(t[e:e + 2], "big" if bo == ">" else "little")
            out[tag] = e
        nxt = int.from_bytes(t[off + 2 + n * 12:off + 4 + n * 12], "big" if bo == ">" else "little")
        return out, nxt

    def read_val(e, typ):
        cnt = int.from_bytes(t[e + 4:e + 8], "big" if bo == ">" else "little")
        if typ == 3:  # SHORT
            return int.from_bytes(t[e + 8:e + 10], "big" if bo == ">" else "little")
        if typ == 1:
            return t[e + 8:e + 8 + cnt]
        off = int.from_bytes(t[e + 8:e + 12], "big" if bo == ">" else "little")
        return off

    base = int.from_bytes(t[4:8], "big" if bo == ">" else "little")
    i0, _ = ifd(base)
    res = {}
    if 0x8769 in i0:
        eo = read_val(i0[0x8769], 4)
        ie, _ = ifd(eo)
        if 0x9003 in ie:
            e = ie[0x9003]
            off = read_val(e, 2)
            res["taken"] = t[off:off + 19].decode("ascii", "replace")
    if 0x8825 in i0:
        go = read_val(i0[0x8825], 4)
        ig, _ = ifd(go)

        def rat(tag):
            if tag not in ig:
                return None
            e = ig[tag]
            cnt = int.from_bytes(t[e + 4:e + 8], "big" if bo == ">" else "little")
            off = int.from_bytes(t[e + 8:e + 12], "big" if bo == ">" else "little")
            vals = []
            for k in range(cnt):
                n_ = int.from_bytes(t[off + k * 8:off + k * 8 + 4], "big" if bo == ">" else "little")
                d_ = int.from_bytes(t[off + k * 8 + 4:off + k * 8 + 8], "big" if bo == ">" else "little")
                vals.append(n_ / d_ if d_ else 0.0)
            return vals

        lat, lon = rat(0x0002), rat(0x0004)
        if lat and lon and len(lat) == 3 and len(lon) == 3:
            res["lat"] = lat[0] + lat[1] / 60 + lat[2] / 3600
            res["lon"] = lon[0] + lon[1] / 60 + lon[2] / 3600
            if 0x0001 in ig:
                ref = read_val(ig[0x0001], 1)
                if isinstance(ref, bytes) and ref[:1] == b"S":
                    res["lat"] = -res["lat"]
            if 0x0003 in ig:
                ref = read_val(ig[0x0003], 1)
                if isinstance(ref, bytes) and ref[:1] == b"W":
                    res["lon"] = -res["lon"]
    return res


def mp4_meta(path):
    """从 MP4/MOV 的 moov 里取 GPS（©xyz / ISO6709）和创建时间。"""
    try:
        size = os.path.getsize(path)
    except OSError:
        return {}
    res = {}
    try:
        with open(path, "rb") as f:
            pos = 0
            while pos + 8 <= size:
                f.seek(pos)
                hdr = f.read(8)
                if len(hdr) < 8:
                    break
                bsize = int.from_bytes(hdr[:4], "big")
                typ = hdr[4:8]
                off = pos + 8
                if bsize == 1:
                    ext = f.read(8)
                    if len(ext) < 8:
                        break
                    bsize = int.from_bytes(ext, "big")
                    off = pos + 16
                elif bsize == 0:
                    bsize = size - pos
                if bsize < 8:
                    break
                if typ == b"moov":
                    f.seek(off)
                    data = f.read(min(bsize - 8, 32 * 1024 * 1024))
                    m = GPS_RE_LATLON.search(data.decode("latin-1", "ignore"))
                    if m:
                        res["lat"] = float(m.group(1))
                        res["lon"] = float(m.group(2))
                    i = data.find(b"mvhd")
                    if i >= 0 and i + 20 <= len(data):
                        ver = data[i + 4]
                        if ver == 0:
                            ts = int.from_bytes(data[i + 8:i + 12], "big")
                        else:
                            ts = int.from_bytes(data[i + 12:i + 20], "big")
                        if ts > EXIF_EPOCH_MP4:
                            dt = datetime(1970, 1, 1) + timedelta(seconds=ts - EXIF_EPOCH_MP4)
                            res["taken_utc"] = dt.strftime("%Y-%m-%dT%H:%M:%SZ")
                    break
                pos += bsize
    except Exception:
        return {}
    return res


def filename_time(path):
    m = TIME_RE_FILE.search(os.path.basename(path))
    if not m:
        return None
    try:
        return datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S")
    except Exception:
        return None


def media_info(path):
    """返回 {taken, lat, lon, source}，全部尽力而为。"""
    ext = os.path.splitext(path)[1].lower()
    info = {}
    if ext in VIDEO_EXT:
        meta = mp4_meta(path)
        if meta.get("taken_utc"):
            info["taken"] = meta["taken_utc"]
        if "lat" in meta:
            info["lat"], info["lon"] = meta["lat"], meta["lon"]
            info["source"] = "mp4"
    else:
        tags = exiv2_tags(path, [
            "DateTimeOriginal", "ImageDateTime", "DateTime", "GPSLatitude", "GPSLongitude",
            "GPSLatitudeRef", "GPSLongitudeRef",
        ])
        for key in ("Exif.Photo.DateTimeOriginal", "Exif.Image.DateTime", "Exif.Photo.DateTime"):
            if key in tags:
                info["taken"] = tags[key]
                break
        if "Exif.GPSInfo.GPSLatitude" in tags and "Exif.GPSInfo.GPSLongitude" in tags:
            lat = rational_to_float(tags["Exif.GPSInfo.GPSLatitude"])
            lon = rational_to_float(tags["Exif.GPSInfo.GPSLongitude"])
            if lat is not None and lon is not None:
                if tags.get("Exif.GPSInfo.GPSLatitudeRef", "N").startswith("S"):
                    lat = -lat
                if tags.get("Exif.GPSInfo.GPSLongitudeRef", "E").startswith("W"):
                    lon = -lon
                info["lat"], info["lon"] = lat, lon
                info["source"] = "exiv2"
        if "lat" not in info and ext in (".jpg", ".jpeg"):
            fb = jpeg_exif_fallback(path)
            if "taken" in fb and "taken" not in info:
                info["taken"] = fb["taken"]
            if "lat" in fb:
                info["lat"], info["lon"] = fb["lat"], fb["lon"]
                info["source"] = "jpeg-fallback"
    if "taken" not in info:
        ft = filename_time(path)
        if ft:
            info["taken"] = ft.strftime("%Y-%m-%dT%H:%M:%S")
            info["time_source"] = "filename"
        else:
            try:
                info["taken"] = datetime.fromtimestamp(os.path.getmtime(path)).strftime("%Y-%m-%dT%H:%M:%S")
                info["time_source"] = "mtime"
            except OSError:
                pass
    return info


def haversine_km(lat1, lon1, lat2, lon2):
    from math import radians, sin, cos, asin, sqrt
    r = 6371.0
    dlat = radians(lat2 - lat1)
    dlon = radians(lon2 - lon1)
    a = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2) ** 2
    return 2 * r * asin(min(1.0, sqrt(a)))


def sha256_file(path, chunk=1024 * 1024):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def walk_media(root, skip_screenshot=False, include_hidden=False):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d != "@eaDir" and (include_hidden or not d.startswith("."))]
        for fn in filenames:
            if fn.startswith(".") and not include_hidden:
                continue
            if os.path.splitext(fn)[1].lower() not in MEDIA_EXT:
                continue
            p = os.path.join(dirpath, fn)
            if skip_screenshot and is_screenshot_path(p):
                continue
            yield p


def is_screenshot_path(path):
    p = path.replace(os.sep, "/")
    return any(m in p for m in SCREENSHOT_MARKERS)


class Cache:
    """按 (path,size,mtime) 失效的 JSON 缓存。"""

    def __init__(self, path):
        self.path = path
        self.data = {}
        try:
            with open(path, "r", encoding="utf-8") as f:
                self.data = json.load(f)
        except Exception:
            self.data = {}
        self.dirty = False

    def get(self, p, st):
        v = self.data.get(p)
        if v and v.get("size") == st.st_size and v.get("mtime") == int(st.st_mtime):
            return v
        return None

    def put(self, p, st, **kw):
        rec = {"size": st.st_size, "mtime": int(st.st_mtime)}
        rec.update(kw)
        self.data[p] = rec
        self.dirty = True

    def save(self):
        if not self.dirty:
            return
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.data, f, ensure_ascii=False)
        os.replace(tmp, self.path)
        self.dirty = False


def map_source(path, input_root, source_rules):
    """先按 --source-map 的前缀匹配，再回落到手机目录结构推断。"""
    rel = os.path.relpath(path, input_root).replace(os.sep, "/")
    for pre, nm in source_rules:
        if rel.startswith(pre + "/") or rel == pre:
            return nm
    return phone_source_dir(path, input_root)


def phone_source_dir(path, input_root):
    """推断手机原始来源目录名（Camera / WeiXin / Gallery / 根目录 …）。"""
    rel = os.path.relpath(path, input_root)
    parts = rel.split(os.sep)[:-1]
    for marker in PHONE_MARKERS:
        if marker in parts:
            i = parts.index(marker)
            if i + 1 < len(parts):
                nxt = parts[i + 1]
                return nxt if not re.fullmatch(r"\d{4}", nxt) else "根目录"
            return "根目录"
    if parts:
        return parts[0]
    return "根目录"


def build_anchor_index(photo_root, regions, geo_cache, max_km):
    anchors = []
    scanned = 0
    for region in regions:
        d = os.path.join(photo_root, region)
        if not os.path.isdir(d):
            continue
        for p in walk_media(d):
            scanned += 1
            if scanned % 500 == 0:
                log("  索引锚点 %d …" % scanned)
            try:
                st = os.stat(p)
            except OSError:
                continue
            hit = geo_cache.get(p, st)
            if hit is None:
                info = media_info(p)
                geo_cache.put(p, st, lat=info.get("lat"), lon=info.get("lon"))
                lat, lon = info.get("lat"), info.get("lon")
            else:
                lat, lon = hit.get("lat"), hit.get("lon")
            if lat is not None and lon is not None:
                anchors.append((lat, lon, region))
    geo_cache.save()
    log("锚点：%d 个（扫描 %d 个库内文件）" % (len(anchors), scanned))
    return anchors


def nearest_region(anchors, lat, lon, max_km):
    """返回 (命中地名 或 None, 到最近锚点距离 km, 最近锚点地名)。"""
    best = None
    for alat, alon, region in anchors:
        d = haversine_km(lat, lon, alat, alon)
        if best is None or d < best[0]:
            best = (d, region)
    if not best:
        return None, None, None
    if best[0] <= max_km:
        return best[1], best[0], best[1]
    return None, best[0], best[1]


def build_size_index(photo_root):
    idx = {}
    for p in walk_media(photo_root):
        try:
            sz = os.path.getsize(p)
        except OSError:
            continue
        idx.setdefault(sz, []).append(p)
    return idx


def unique_dest(path):
    if not os.path.exists(path):
        return path
    base, ext = os.path.splitext(path)
    n = 1
    while True:
        cand = "%s_%d%s" % (base, n, ext)
        if not os.path.exists(cand):
            return cand
        n += 1


def main():
    ap = argparse.ArgumentParser(description="手机照片导入 NAS（地名平铺规则）")
    ap.add_argument("--input", required=True, help="来源目录（DCIM/Pictures 或它们的上级/暂存目录）")
    ap.add_argument("--photo-root", default=DEFAULT_PHOTO_ROOT)
    ap.add_argument("--state-dir", default=DEFAULT_STATE_DIR)
    ap.add_argument("--regions-file", help="地名列表文件，一行一个；缺省用内置列表")
    ap.add_argument("--region-map", help="CSV: name,lat,lon —— 给新地名加锚点")
    ap.add_argument("--assign-csv", help="归属规则 CSV: name,lat,lon,radius_km（库内锚点匹配不到时按行顺序套用）")
    ap.add_argument("--source-map", help="来源目录映射，每行 相对路径前缀|来源名")
    ap.add_argument("--dedupe-extra", action="append", default=[], help="额外去重根目录（可重复），如 /volume1/video")
    ap.add_argument("--assume-region", help="本批所有有 GPS 的文件都归到这个地名")
    ap.add_argument("--unknown-dir", help="无法判断地域的文件放这里（相对 photo-root）；缺省不导入只报告")
    ap.add_argument("--max-km", type=float, default=DEFAULT_MAX_KM, help="就近匹配半径（默认 30km）")
    ap.add_argument("--mode", choices=["copy", "move"], default="copy")
    ap.add_argument("--cleanup-source", action="store_true", help="copy 校验通过后删除来源文件（记录清单）")
    ap.add_argument("--include-screenshots", action="store_true")
    ap.add_argument("--include-hidden", action="store_true", help="连隐藏目录（.cache/.thumbnails 等）里的媒体一起提")
    ap.add_argument("--no-dedupe", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--verbose", action="store_true", help="逐文件打印判定过程（stderr）")
    ap.add_argument("--version", action="version", version=VERSION)
    args = ap.parse_args()

    input_root = os.path.abspath(args.input)
    photo_root = os.path.abspath(args.photo_root)
    state_dir = os.path.abspath(args.state_dir)
    if not os.path.isdir(input_root):
        log("来源目录不存在：%s" % input_root)
        return 2
    if os.path.commonpath([input_root, photo_root]) == photo_root:
        log("拒绝：来源目录在照片库内部（%s）" % input_root)
        return 2

    regions = DEFAULT_REGIONS
    if args.regions_file:
        with open(args.regions_file, encoding="utf-8") as f:
            regions = [x.strip() for x in f if x.strip() and not x.startswith("#")]
    assign_rules = []
    if args.assign_csv:
        with open(args.assign_csv, encoding="utf-8") as f:
            for row in csv.reader(f):
                if not row or row[0].startswith("#"):
                    continue
                if len(row) >= 4:
                    assign_rules.append((row[0].strip(), float(row[1]), float(row[2]), float(row[3])))
    source_rules = []
    if args.source_map:
        with open(args.source_map, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                if "|" in line:
                    pre, nm = line.split("|", 1)
                elif "," in line:
                    pre, nm = line.split(",", 1)
                else:
                    continue
                source_rules.append((pre.strip().strip("/"), nm.strip()))
    extra_anchors = []
    if args.region_map:
        with open(args.region_map, encoding="utf-8") as f:
            for row in csv.reader(f):
                if len(row) >= 3 and not row[0].startswith("#"):
                    extra_anchors.append((float(row[1]), float(row[2]), row[0].strip()))

    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    run_dir = os.path.join(state_dir, "import-" + ts)
    if not args.dry_run:
        os.makedirs(run_dir, exist_ok=True)
    index_dir = os.path.join(state_dir, ".index")
    os.makedirs(index_dir, exist_ok=True)

    log("== 扫描来源：%s" % input_root)
    all_files = list(walk_media(input_root, include_hidden=args.include_hidden))
    shots = [p for p in all_files if is_screenshot_path(p)]
    screenshots = [] if args.include_screenshots else shots
    shot_set = set(screenshots)
    todo = [p for p in all_files if p not in shot_set]
    log("媒体 %d 个，其中截图 %d 个（%s）" % (len(all_files), len(screenshots), "保留" if args.include_screenshots else "跳过"))

    log("== 建库内锚点（地域推断用，有缓存）")
    geo_cache = Cache(os.path.join(index_dir, "geo.json"))
    anchors = build_anchor_index(photo_root, regions, geo_cache, args.max_km) + extra_anchors
    if args.assume_region:
        log("  使用 --assume-region=%s（有 GPS 的文件强制归此）" % args.assume_region)

    log("== 建库内大小索引（去重用）")
    size_index = {}
    if not args.no_dedupe:
        for root in [photo_root] + [os.path.abspath(x) for x in args.dedupe_extra]:
            for sz, paths in build_size_index(root).items():
                size_index.setdefault(sz, []).extend(paths)
    hash_cache = Cache(os.path.join(index_dir, "hashes.json"))

    rows = []
    planned_dests = set()
    dups = 0
    unknown = {}
    place_counts = {}
    errors = []
    batch_seen = {}

    for n, src in enumerate(todo, 1):
        if n % 200 == 0:
            log("  处理 %d/%d …" % (n, len(todo)))
        try:
            st = os.stat(src)
            digest = sha256_file(src)
        except OSError as e:
            errors.append((src, str(e)))
            continue
        key = (st.st_size, digest)
        if args.verbose:
            log("  %s  %d B" % (os.path.basename(src), st.st_size))
        if key in batch_seen:
            dups += 1
            rows.append({"old_path": src, "new_path": "", "bytes": st.st_size, "action": "dup-batch",
                         "region": "", "phone_source": "", "taken": "", "lat": "", "lon": "",
                         "dup_of": batch_seen[key]})
            continue

        is_dup_lib = False
        if not args.no_dedupe:
            for cand in size_index.get(st.st_size, []):
                try:
                    cst = os.stat(cand)
                except OSError:
                    continue
                hit = hash_cache.get(cand, cst)
                chash = hit.get("sha256") if hit else None
                if chash is None:
                    try:
                        chash = sha256_file(cand)
                    except OSError:
                        continue
                    hash_cache.put(cand, cst, sha256=chash)
                if chash == digest:
                    is_dup_lib = True
                    rows.append({"old_path": src, "new_path": "", "bytes": st.st_size, "action": "dup-library",
                                 "region": "", "phone_source": "", "taken": "", "lat": "", "lon": "",
                                 "dup_of": cand})
                    dups += 1
                    break
        if is_dup_lib:
            if args.verbose:
                log("    -> 库内重复，跳过")
            continue

        info = media_info(src)
        lat, lon = info.get("lat"), info.get("lon")
        region = None
        dist = None
        hint = None
        if lat is not None and lon is not None:
            if args.assume_region:
                region = args.assume_region
            else:
                region, dist, hint = nearest_region(anchors, lat, lon, args.max_km)
                if not region and assign_rules:
                    for nm, rlat, rlon, rkm in assign_rules:
                        d = haversine_km(lat, lon, rlat, rlon)
                        if d <= rkm:
                            region, dist, hint = nm, d, nm
                            break
                if extra_anchors:
                    region2, dist2, hint2 = nearest_region(extra_anchors, lat, lon, args.max_km)
                    if region2:
                        region = region2
                    elif dist2 is not None and (dist is None or dist2 < dist):
                        dist, hint = dist2, hint2
        if args.verbose:
            log("    gps=%s  taken=%s  判定=%s  dist=%s" % (
                "无" if lat is None else ("%.4f,%.4f" % (lat, lon)),
                info.get("taken", "-"), region or "未知", "-" if dist is None else "%.1fkm" % dist))
        if region:
            dest_dir = os.path.join(photo_root, region)
        elif lat is not None and lon is not None:
            if args.unknown_dir:
                dest_dir = os.path.join(photo_root, args.unknown_dir)
            else:
                k = "%.2f,%.2f" % (lat, lon)
                u = unknown.setdefault(k, {"count": 0, "sample": src, "dist": dist, "hint": hint, "taken": []})
                u["count"] += 1
                if len(u["taken"]) < 3:
                    u["taken"].append(info.get("taken", ""))
                continue
        else:
            srcname = map_source(src, input_root, source_rules)
            dest_dir = os.path.join(photo_root, "手机杂项", srcname)
            region = "手机杂项/" + srcname

        dest = unique_dest(os.path.join(dest_dir, os.path.basename(src)))
        if args.dry_run:
            while dest in planned_dests:
                root_, ext_ = os.path.splitext(dest)
                m_ = re.search(r"_\d+$", root_)
                dest = (root_[:m_.start()] if m_ else root_) + "_%d%s" % (
                    (int(m_.group(0)[1:]) + 1 if m_ else 1), ext_)
            planned_dests.add(dest)
        place_counts[region] = place_counts.get(region, 0) + 1
        rows.append({"old_path": src, "new_path": dest, "bytes": st.st_size,
                     "action": "would-" + args.mode if args.dry_run else ("move" if args.mode == "move" else "copy"),
                     "region": region, "phone_source": map_source(src, input_root, source_rules),
                     "taken": info.get("taken", ""),
                     "lat": "" if lat is None else "%.6f" % lat,
                     "lon": "" if lon is None else "%.6f" % lon,
                     "dup_of": ""})
        batch_seen[key] = dest

        if args.dry_run:
            continue
        os.makedirs(dest_dir, exist_ok=True)
        try:
            if args.mode == "move":
                shutil.move(src, dest)
            else:
                tmp = os.path.join(dest_dir, ".phoneimport.tmp")
                shutil.copy2(src, tmp)
                os.replace(tmp, dest)
            if os.path.getsize(dest) != st.st_size:
                raise IOError("大小校验失败")
            geo_cache.put(dest, os.stat(dest), lat=lat, lon=lon)
            hash_cache.put(dest, os.stat(dest), sha256=digest)
        except Exception as e:
            errors.append((src, str(e)))
            rows.pop()

    geo_cache.save()
    hash_cache.save()

    if args.cleanup_source and args.mode == "copy" and not args.dry_run:
        cleaned = []
        for r in rows:
            if r["action"] == "copy" and os.path.exists(r["new_path"]) and os.path.exists(r["old_path"]):
                try:
                    if os.path.getsize(r["new_path"]) == os.path.getsize(r["old_path"]):
                        os.remove(r["old_path"])
                        cleaned.append(r["old_path"])
                except OSError:
                    pass
        if cleaned:
            with open(os.path.join(run_dir, "cleanup-source.csv"), "w", newline="", encoding="utf-8") as f:
                w = csv.writer(f)
                w.writerow(["deleted_source"])
                for p in cleaned:
                    w.writerow([p])
        log("已删除来源文件 %d 个（清单 cleanup-source.csv）" % len(cleaned))

    if screenshots and not args.dry_run:
        with open(os.path.join(run_dir, "screenshots.csv"), "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["screenshot_path"])
            for p in screenshots:
                w.writerow([p])

    if not args.dry_run and rows:
        manifest = os.path.join(run_dir, "manifest.csv")
        with open(manifest, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=["old_path", "new_path", "bytes", "action", "region",
                                              "phone_source", "taken", "lat", "lon", "dup_of"])
            w.writeheader()
            w.writerows(rows)
        rb = os.path.join(run_dir, "rollback.sh")
        rl = os.path.join(run_dir, "rollback.list")
        with open(rl, "w", encoding="utf-8") as f:
            for r in rows:
                # 只列本次真正写入的文件；dup 行不碰（那可能是库内原有文件）
                if r["action"] in ("copy", "move") and r["new_path"]:
                    f.write("%s\t%s\t%s\t%s\n" % (r["action"], r["old_path"], r["new_path"], r["bytes"]))
        with open(rb, "w", encoding="utf-8") as f:
            f.write("#!/bin/bash\n# 撤销本次导入：只处理 copy/move 行；大小不符则跳过；dup 行永不删除\nset -u\n")
            f.write('LIST="%s"\n' % rl)
            f.write("while IFS=$'\\t' read -r action old new bytes; do\n")
            f.write('  case "$action" in\n')
            f.write('    copy) if [ -f "$new" ] && [ "$(stat -c %s -- "$new")" = "$bytes" ]; then rm -f -- "$new" && echo "removed $new"; fi;;\n')
            f.write('    move) if [ -f "$new" ]; then mkdir -p -- "$(dirname "$old")" && mv -n -- "$new" "$old" && echo "restored $old"; fi;;\n')
            f.write('  esac\n')
            f.write('done < "$LIST"\n')
        os.chmod(rb, 0o755)

    # 报告
    lines = []
    lines.append("# 手机导入报告 %s" % ts)
    lines.append("")
    lines.append("- 来源：`%s`" % input_root)
    lines.append("- 模式：%s%s" % (args.mode, "（dry-run，未写入）" if args.dry_run else ""))
    lines.append("- 媒体：%d 个，跳过截图 %d 个，导入 %d 个，重复跳过 %d 个，失败 %d 个"
                 % (len(all_files), len(screenshots), len(rows) - dups, dups, len(errors)))
    lines.append("")
    lines.append("## 落盘分布")
    for k in sorted(place_counts):
        lines.append("- %s：%d" % (k, place_counts[k]))
    if unknown:
        lines.append("")
        lines.append("## 有 GPS 但匹配不到已有地名（未导入，需人工命名后重跑）")
        for k in sorted(unknown, key=lambda x: -unknown[x]["count"]):
            u = unknown[k]
            near = ""
            if u.get("dist") is not None and u.get("hint"):
                near = "，最近地名「%s」约 %.0f km" % (u["hint"], u["dist"])
            lines.append("- 坐标 %s：%d 个%s；样例时间 %s"
                         % (k, u["count"], near, ", ".join([t for t in u["taken"] if t]) or "-"))
        lines.append("")
        lines.append("处理：确认地名后追加 `--region-map`（name,lat,lon）或 `--assume-region <地名>` 重跑。")
    if errors:
        lines.append("")
        lines.append("## 失败")
        for p, e in errors[:50]:
            lines.append("- %s：%s" % (p, e))
    report = "\n".join(lines) + "\n"
    print(report)
    if not args.dry_run:
        with open(os.path.join(run_dir, "report.md"), "w", encoding="utf-8") as f:
            f.write(report)
        log("产物目录：%s" % run_dir)
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main())
