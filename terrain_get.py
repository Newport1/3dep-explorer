#!/usr/bin/env python3
"""terrain-get — coverage check + small-box 3DEP LPC pull.

Lat/lon first. Stdlib-only for the coverage card.
laspy/lazrs/matplotlib only for --pull / --pack-viewer.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

INDEX_URL = (
    "https://index.nationalmap.gov/arcgis/rest/services/"
    "3DEPElevationIndex/MapServer/24/query"
)
EPT_URL = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/{workunit}/ept.json"
LPC_FILE = "USGS_LPC_{project}_{tile}.laz"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
DEFAULT_MAX_TILES = 4
INDEX_QUERY_ATTEMPTS = 6
INDEX_QUERY_BACKOFF_S = (0.25, 0.5, 0.75, 1.0, 1.0)

_COL_SETS = (
    "ABCDEFGHJKLMNPQRSTUV",
    "FGHJKLMNPQRSTUVABCDE",
)
_ROW_ODD = "ABCDEFGHJKLMNPQRSTUV"


def parse_radius(text: str) -> float:
    raw = text.strip().lower().replace(" ", "")
    if raw.endswith("km"):
        return float(raw[:-2]) * 1000.0
    if raw.endswith("m"):
        return float(raw[:-1])
    return float(raw)


def latband(lat: float) -> str:
    if not -80 <= lat < 84:
        raise ValueError("MGRS latitude bands only cover 80S–84N")
    letters = "CDEFGHJKLMNPQRSTUVWX"
    return letters[min(19, int(math.floor((lat + 80) / 8)))]


def utm_zone(lon: float) -> int:
    return int((lon + 180) / 6) + 1


def latlon_to_utm(lat: float, lon: float) -> tuple[int, float, float]:
    zone = utm_zone(lon)
    a = 6378137.0
    f = 1 / 298.257223563
    k0 = 0.9996
    e2 = f * (2 - f)
    ep2 = e2 / (1 - e2)
    latr, lonr = math.radians(lat), math.radians(lon)
    lon0 = math.radians((zone - 1) * 6 - 180 + 3)
    n = a / math.sqrt(1 - e2 * math.sin(latr) ** 2)
    t = math.tan(latr) ** 2
    c = ep2 * math.cos(latr) ** 2
    aa = (lonr - lon0) * math.cos(latr)
    m = a * (
        (1 - e2 / 4 - 3 * e2**2 / 64 - 5 * e2**3 / 256) * latr
        - (3 * e2 / 8 + 3 * e2**2 / 32 + 45 * e2**3 / 1024) * math.sin(2 * latr)
        + (15 * e2**2 / 256 + 45 * e2**3 / 1024) * math.sin(4 * latr)
        - (35 * e2**3 / 3072) * math.sin(6 * latr)
    )
    e = k0 * n * (
        aa
        + (1 - t + c) * aa**3 / 6
        + (5 - 18 * t + t**2 + 72 * c - 58 * ep2) * aa**5 / 120
    ) + 500000.0
    nn = k0 * (
        m
        + n
        * math.tan(latr)
        * (
            aa**2 / 2
            + (5 - t + 9 * c + 4 * c**2) * aa**4 / 24
            + (61 - 58 * t + t**2 + 600 * c - 330 * ep2) * aa**6 / 720
        )
    )
    return zone, e, nn


def usgs_tile_id(lat: float, lon: float) -> str:
    """1 km USNG / MGRS cell used in USGS LPC filenames (no spaces)."""
    zone, e, n = latlon_to_utm(lat, lon)
    col_set = (zone - 1) % 3
    cols = "ABCDEFGHJKLMNPQRSTUV"
    start = (col_set * 8) % 20
    e_idx = int(e) // 100000 - 1
    col = cols[(start + e_idx) % 20]
    rows = _ROW_ODD if zone % 2 else _COL_SETS[1]
    n_idx = int(n) // 100000
    row = rows[n_idx % 20]
    e_km = (int(e) // 1000) % 100
    n_km = (int(n) // 1000) % 100
    return f"{zone}{latband(lat)}{col}{row}{e_km:02d}0{n_km:02d}0"


def destination(lat: float, lon: float, bearing_deg: float, dist_m: float) -> tuple[float, float]:
    r = 6378137.0
    br = math.radians(bearing_deg)
    lat1, lon1 = math.radians(lat), math.radians(lon)
    lat2 = math.asin(
        math.sin(lat1) * math.cos(dist_m / r)
        + math.cos(lat1) * math.sin(dist_m / r) * math.cos(br)
    )
    lon2 = lon1 + math.atan2(
        math.sin(br) * math.sin(dist_m / r) * math.cos(lat1),
        math.cos(dist_m / r) - math.sin(lat1) * math.sin(lat2),
    )
    return math.degrees(lat2), math.degrees(lon2)


def tiles_for_circle(lat: float, lon: float, radius_m: float) -> list[str]:
    samples = [(lat, lon)]
    rings = max(8, int(math.ceil(radius_m / 250.0)) * 8)
    for i in range(rings):
        samples.append(destination(lat, lon, i * (360.0 / rings), radius_m))
    seen: dict[str, None] = {}
    for slat, slon in samples:
        seen.setdefault(usgs_tile_id(slat, slon), None)
    return list(seen)


def http_json(url: str, timeout: int = 30) -> dict:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": UA, "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as exc:
        if exc.code != 403:
            raise
        import subprocess
        raw = subprocess.check_output(
            ["curl", "-fsSL", "-A", UA, "--max-time", str(timeout), url],
            text=True,
        )
        return json.loads(raw)


def http_exists(url: str, timeout: int = 20) -> bool:
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return 200 <= resp.status < 400
    except urllib.error.HTTPError as exc:
        return exc.code == 200
    except Exception:
        return False


def _index_payload_error(data) -> str | None:
    """Return a service-error detail, or None when the payload is a query result.

    The USGS index sometimes answers HTTP 200 with {"error": {...}} and no
    features key. That is a failed query, not an empty coverage result.
    Only an explicit features list is a successful lookup.
    """
    if not isinstance(data, dict):
        return "response was not a JSON object"
    if "error" in data:
        err = data.get("error")
        if isinstance(err, dict) and err.get("message"):
            return str(err["message"])
        return "error body"
    if "features" not in data or not isinstance(data.get("features"), list):
        return "response had no features list"
    return None


def _index_retry_detail(exc: BaseException) -> str:
    reason = getattr(exc, "reason", None)
    if reason:
        return str(reason)
    return str(exc) or type(exc).__name__


def query_workunit(lat: float, lon: float) -> dict | None:
    params = (
        f"geometry={lon},{lat}&geometryType=esriGeometryPoint&inSR=4326"
        "&spatialRel=esriSpatialRelIntersects&outFields=*&returnGeometry=false&f=json"
    )
    url = f"{INDEX_URL}?{params}"
    last_detail = "unknown error"
    for attempt in range(INDEX_QUERY_ATTEMPTS):
        try:
            data = http_json(url)
        except urllib.error.HTTPError as exc:
            if exc.code == 403 or not (500 <= int(exc.code) <= 599):
                raise SystemExit(
                    f"3DEP index query failed ({exc.code}). "
                    "The National Map sometimes 403s non-browser clients; retry."
                ) from exc
            last_detail = f"HTTP {exc.code}"
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
            last_detail = _index_retry_detail(exc)
        else:
            detail = _index_payload_error(data)
            if detail is None:
                feats = data["features"]
                if not feats:
                    return None
                return feats[0]["attributes"]
            last_detail = detail
        if attempt + 1 < INDEX_QUERY_ATTEMPTS:
            delay = INDEX_QUERY_BACKOFF_S[min(attempt, len(INDEX_QUERY_BACKOFF_S) - 1)]
            time.sleep(delay)
    raise SystemExit(
        f"The USGS 3DEP index returned an error ({last_detail}). Try again."
    )


def probe_ept(workunit: str) -> dict:
    url = EPT_URL.format(workunit=workunit)
    try:
        body = http_json(url)
        return {"url": url, "ok": True, "srs": body.get("srs"), "bounds": body.get("bounds")}
    except Exception as exc:
        return {"url": url, "ok": False, "error": str(exc)}


def ms_to_date(ms) -> str | None:
    if not ms:
        return None
    try:
        import datetime
        return datetime.datetime.fromtimestamp(int(ms) / 1000, datetime.timezone.utc).date().isoformat()
    except Exception:
        return str(ms)


def coverage_card(place: str | None, lat: float, lon: float, radius_m: float) -> dict:
    wu = query_workunit(lat, lon)
    tile = usgs_tile_id(lat, lon)
    tiles = tiles_for_circle(lat, lon, radius_m)
    ept = probe_ept(wu["workunit"]) if wu else {"ok": False, "url": None}
    card = {
        "place": place,
        "lat": lat,
        "lon": lon,
        "radius_m": radius_m,
        "center_tile": tile,
        "tiles": tiles,
        "tile_count": len(tiles),
        "workunit": None if not wu else {
            "name": wu.get("workunit"),
            "id": wu.get("workunit_id"),
            "project": wu.get("project"),
            "project_id": wu.get("project_id"),
            "ql": wu.get("ql"),
            "spec": wu.get("spec"),
            "horiz_crs": wu.get("horiz_crs"),
            "vert_crs": wu.get("vert_crs"),
            "geoid": wu.get("geoid"),
            "collect_start": ms_to_date(wu.get("collect_start")),
            "collect_end": ms_to_date(wu.get("collect_end")),
            "lpc_category": wu.get("lpc_category"),
            "lpc_link": wu.get("lpc_link"),
            "metadata_link": wu.get("metadata_link"),
        },
        "ept": ept,
    }
    return card


def print_card(card: dict) -> None:
    wu = card["workunit"]
    ept = card["ept"]
    print(f"{card['lat']}, {card['lon']}")
    print("        ↓")
    r = card["radius_m"]
    rtxt = f"{r/1000:.2f} km" if r >= 1000 else f"{r:.0f} m"
    print(f"[ {rtxt} ] radius")
    print("        ↓")
    if not wu:
        print("No USGS 3DEP lidar coverage at this location.")
        print("3DEP covers the United States and its territories.")
        print("Try another latitude and longitude.")
        return
    print("Find 3DEP coverage")
    print("        ↓")
    print("┌──────────────────────────────────────────────━")
    print(f"│ Dataset: {wu['name']:<36}│")
    ept_line = "published" if ept.get("ok") else "not published for this workunit"
    print(f"│ EPT: {ept_line:<40}│")
    crs = f"EPSG:{wu['horiz_crs']} / EPSG:{wu['vert_crs']} {wu.get('geoid') or ''}".strip()
    print(f"│ CRS: {crs:<40}│")
    print(f"│ QL: {str(wu['ql']):<41}│")
    print(f"│ LPC tiles: {card['tile_count']} × 1 km USNG ({card['center_tile']:<14})│")
    print("└──────────────────────────────────────────────┘")
    if wu.get("lpc_link"):
        print(f"LPC: {wu['lpc_link']}")
    if ept.get("url"):
        print(f"EPT: {ept['url']}  ({'ok' if ept.get('ok') else 'missing'})")


def _probe_total(url: str) -> int | None:
    """Total byte size of a URL via a 1-byte range request, else None.

    206 -> parse Content-Range. 200 -> the server ignored the range, so
    Content-Length is the total. Anything else (429, missing headers,
    network error) -> None; callers treat that as "size unknown".
    """
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Range": "bytes=0-0"})
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            if resp.status == 206:
                cr = resp.headers.get("Content-Range") or ""
                total = cr.rsplit("/", 1)[-1]
                return int(total) if total.isdigit() else None
            cl = resp.headers.get("Content-Length")
            return int(cl) if cl and cl.isdigit() else None
    except Exception:
        return None


def download(url: str, dest: Path) -> None:
    """Download with resume + size verification.

    The USGS delivery host rate-limits (HTTP 429) and drops streams
    mid-file. The previous implementation renamed whatever arrived, so a
    truncated tile only failed later, inside laspy, as a corrupt LAZ
    (observed 2026-11-11: 99,843,840 bytes accepted for a tile whose
    header promises 20,952,449 points). Now: resume the .part with Range
    requests, learn the expected size from a range probe, retry with
    backoff, and promote .part -> dest only at full size.
    """
    import time

    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    total = _probe_total(url)
    streamed_clean = False
    for attempt in range(12):
        have = part.stat().st_size if part.exists() else 0
        if total is not None and have >= total:
            break
        try:
            headers = {"User-Agent": UA, "Accept": "*/*"}
            if have:
                headers["Range"] = f"bytes={have}-"
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=300) as resp, open(
                part, "ab" if (have and resp.status == 206) else "wb"
            ) as out:
                while True:
                    chunk = resp.read(1024 * 1024)
                    if not chunk:
                        break
                    out.write(chunk)
            streamed_clean = True
        except urllib.error.HTTPError:
            import subprocess

            result = subprocess.run(
                ["curl", "-fL", "-C", "-", "-A", UA, "--max-time", "300",
                 "-o", str(part), url],
                check=False,
            )
            if result.returncode == 0:
                streamed_clean = True
        have = part.stat().st_size if part.exists() else 0
        if total is None:
            total = _probe_total(url)
        if total is not None and have >= total:
            break
        if total is None and streamed_clean and have > 0:
            # Server never disclosed a size, but a transfer body arrived
            # whole (full 200, or a 206 remainder appended). Accept, but
            # say so (laspy is then the real check).
            print(f"  warning: size unverified for {dest.name}", file=sys.stderr)
            break
        time.sleep(min(240, 20 * (attempt + 1)))
    if total is not None:
        have = part.stat().st_size if part.exists() else 0
        if have != total:
            raise SystemExit(
                f"download incomplete: {dest.name} has {have} of {total} bytes; "
                f"rerun to resume from {part}"
            )
    elif not streamed_clean:
        # Every attempt was refused or cut and the size is unknown: the
        # .part may be a partial file, so do not promote it.
        raise SystemExit(
            f"download incomplete: {dest.name} size unverified and no transfer "
            f"completed cleanly; rerun to resume from {part}"
        )
    part.replace(dest)


def pull_clip(card: dict, out_dir: Path, fmt: str, force: bool, max_tiles: int) -> dict:
    wu = card["workunit"]
    if not wu or not wu.get("lpc_link"):
        raise SystemExit("No LPC link on this workunit — cannot pull.")
    tiles = card["tiles"]
    if len(tiles) > max_tiles and not force:
        raise SystemExit(
            f"{len(tiles)} tiles touch this circle (limit {max_tiles}). "
            "Pass --force --max-tiles N to continue."
        )
    tile_dir = out_dir / "tiles"
    tile_dir.mkdir(parents=True, exist_ok=True)
    paths = []
    project = wu["project"]
    for tile in tiles:
        name = LPC_FILE.format(project=project, tile=tile)
        url = wu["lpc_link"].rstrip("/") + "/LAZ/" + name
        dest = tile_dir / name
        print(f"GET {url}")
        cached = False
        if dest.exists() and dest.stat().st_size > 0:
            total = _probe_total(url)
            if total is None or dest.stat().st_size == total:
                print(f"  cached {dest}")
                cached = True
            else:
                # Truncated cache entry (e.g. a dropped download): demote it
                # to .part so download() resumes from it instead of laspy
                # failing on it later.
                print(f"  cached file truncated ({dest.stat().st_size} of {total} bytes); resuming")
                dest.replace(dest.with_suffix(dest.suffix + ".part"))
        if not cached:
            download(url, dest)
            print(f"  wrote {dest} ({dest.stat().st_size} bytes)")
        paths.append(dest)

    try:
        import laspy
        import numpy as np
    except ImportError as exc:
        raise SystemExit("pip install laspy lazrs  (needed for --pull)") from exc

    arrays = []
    for p in paths:
        arrays.append(laspy.read(str(p)))

    zone, ce, cn = latlon_to_utm(card["lat"], card["lon"])
    radius = card["radius_m"]
    xs, ys, zs, cs = [], [], [], []
    hdr = arrays[0].header
    for las in arrays:
        x = np.asarray(las.x, dtype=np.float64)
        y = np.asarray(las.y, dtype=np.float64)
        z = np.asarray(las.z, dtype=np.float64)
        c = np.asarray(las.classification) if hasattr(las, "classification") else np.zeros(len(x), np.uint8)
        d2 = (x - ce) ** 2 + (y - cn) ** 2
        keep = d2 <= radius * radius
        if keep.any():
            xs.append(x[keep]); ys.append(y[keep]); zs.append(z[keep]); cs.append(c[keep])
    if not xs:
        raise SystemExit("Clip is empty — tile CRS may not be UTM meters for this workunit.")
    x = np.concatenate(xs); y = np.concatenate(ys); z = np.concatenate(zs); c = np.concatenate(cs)
    out = {"points": int(len(x)), "z_min": float(z.min()), "z_max": float(z.max())}

    if fmt in ("laz", "all"):
        header = laspy.LasHeader(point_format=hdr.point_format.id, version=str(hdr.version))
        header.offsets = hdr.offsets
        header.scales = hdr.scales
        clipped = laspy.LasData(header)
        clipped.x = x; clipped.y = y; clipped.z = z
        clipped.classification = c.astype(np.uint8)
        clipped.write(str(out_dir / "clip.laz"))
        out["clip_laz"] = str(out_dir / "clip.laz")

    if fmt in ("ply", "all"):
        ply = out_dir / "clip.ply"
        step = max(1, len(x) // 250_000)
        n = 0
        with open(ply, "w", encoding="ascii") as f:
            f.write("ply\nformat ascii 1.0\n")
            f.write(f"element vertex {(len(x)+step-1)//step}\n")
            f.write("property float x\nproperty float y\nproperty float z\nend_header\n")
            for i in range(0, len(x), step):
                f.write(f"{x[i]:.3f} {y[i]:.3f} {z[i]:.3f}\n")
                n += 1
        out["clip_ply"] = str(ply)
        out["ply_points"] = n

    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        step = max(1, len(x) // 400_000)
        fig, ax = plt.subplots(figsize=(6, 6), dpi=140)
        sc = ax.scatter(x[::step], y[::step], c=z[::step], s=0.15, cmap="terrain", linewidths=0)
        ax.set_aspect("equal"); ax.axis("off")
        fig.colorbar(sc, ax=ax, fraction=0.03, pad=0.02, label="Z m")
        fig.tight_layout(pad=0)
        fig.savefig(out_dir / "preview.png", bbox_inches="tight")
        plt.close(fig)
        out["preview"] = str(out_dir / "preview.png")
    except Exception as exc:
        out["preview_error"] = str(exc)

    meta = dict(card)
    meta["pull"] = out
    (out_dir / "metadata.json").write_text(json.dumps(meta, indent=2) + "\n")
    out["metadata"] = str(out_dir / "metadata.json")
    return out


def pack_viewer(clip_laz: Path, dest: Path, max_points: int = 180_000) -> dict:
    import laspy
    import numpy as np
    dest.mkdir(parents=True, exist_ok=True)
    las = laspy.read(str(clip_laz))
    x = np.asarray(las.x, dtype=np.float64)
    y = np.asarray(las.y, dtype=np.float64)
    z = np.asarray(las.z, dtype=np.float64)
    c = np.asarray(las.classification, dtype=np.uint8) if hasattr(las, "classification") else np.zeros(len(x), np.uint8)
    full = int(len(x))
    keep = ~np.isin(c, (7, 18))
    x, y, z, c = x[keep], y[keep], z[keep], c[keep]
    rng = np.random.default_rng(7)
    if len(x) > max_points:
        idx = rng.choice(len(x), max_points, replace=False)
        x, y, z, c = x[idx], y[idx], z[idx], c[idx]
    cx, cy, cz = float(x.mean()), float(y.mean()), float(z.mean())
    pack = np.column_stack([
        (x - cx).astype(np.float32),
        (y - cy).astype(np.float32),
        (z - cz).astype(np.float32),
        c.astype(np.float32),
    ])
    pack.tofile(dest / "points.bin")
    meta = {
        "source": str(clip_laz),
        "points_full": full,
        "points_preview": int(len(x)),
        "center": [cx, cy, cz],
        "z_min": float(z.min()),
        "z_max": float(z.max()),
        "stride": 4,
        "dtype": "float32",
    }
    (dest / "points.json").write_text(json.dumps(meta, indent=2) + "\n")
    template = Path(__file__).resolve().parent / "viewer" / "index.html"
    if template.exists():
        (dest / "index.html").write_text(template.read_text(encoding="utf-8"), encoding="utf-8")
    return meta


def resolve_target(args) -> tuple[float, float]:
    if len(args.target) == 2:
        try:
            lat = float(args.target[0])
            lon = float(args.target[1])
        except ValueError as exc:
            raise SystemExit("Pass latitude and longitude as numbers, e.g. 38.8895 -77.0353") from exc
        if not -90 <= lat <= 90 or not -180 <= lon <= 180:
            raise SystemExit("Latitude must be between -90 and 90; longitude between -180 and 180.")
        return lat, lon
    raise SystemExit("Pass LAT LON, for example: python3 terrain_get.py 38.8895 -77.0353 --radius 500m")


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="terrain-get")
    p.add_argument("target", nargs="*", help="LAT LON")
    p.add_argument("--radius", default="500m")
    p.add_argument("--json", action="store_true")
    p.add_argument("--pull", nargs="?", const="all", choices=("laz", "ply", "all"))
    p.add_argument("--out", default="out")
    p.add_argument("--force", action="store_true")
    p.add_argument("--max-tiles", type=int, default=DEFAULT_MAX_TILES)
    p.add_argument("--pack-viewer", metavar="CLIP_LAZ", help="Pack clip.laz into a WebGL viewer folder")
    p.add_argument("--viewer-out", default=None)
    args = p.parse_args(argv)
    if args.pack_viewer:
        clip = Path(args.pack_viewer)
        dest = Path(args.viewer_out) if args.viewer_out else clip.parent / "viewer"
        meta = pack_viewer(clip, dest)
        print(json.dumps(meta, indent=2))
        print(f"viewer → {dest / 'index.html'}")
        return 0
    lat, lon = resolve_target(args)
    if not -80 <= lat < 84:
        raise SystemExit("MGRS tile IDs only cover 80S–84N. Pick another latitude.")
    radius = parse_radius(args.radius)
    card = coverage_card(None, lat, lon, radius)
    if args.pull and not card.get("workunit"):
        raise SystemExit(
            "No USGS 3DEP lidar coverage at this location. "
            "3DEP covers the United States and its territories. Try another LAT LON."
        )
    if args.json and not args.pull:
        print(json.dumps(card, indent=2))
    else:
        print_card(card)
        if args.json:
            print(json.dumps(card, indent=2))
    if args.pull:
        out_dir = Path(args.out)
        out_dir.mkdir(parents=True, exist_ok=True)
        result = pull_clip(card, out_dir, args.pull, args.force, args.max_tiles)
        print(json.dumps(result, indent=2))
        try:
            pack_viewer(out_dir / "clip.laz", out_dir / "viewer")
            print(f"viewer → {out_dir / 'viewer' / 'index.html'}")
        except Exception as exc:
            print(f"viewer pack skipped: {exc}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
