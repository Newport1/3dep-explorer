/** Stdlib MGRS / USNG helpers matching terrain_get.py. */

const COLS = "ABCDEFGHJKLMNPQRSTUV";
const ROW_ODD = "ABCDEFGHJKLMNPQRSTUV";
const ROW_EVEN = "FGHJKLMNPQRSTUVABCDE";
const LAT_BANDS = "CDEFGHJKLMNPQRSTUVWX";

export function parseRadius(text: string): number {
  const raw = text.trim().toLowerCase().replace(/\s+/g, "");
  if (raw.endsWith("km")) return Number(raw.slice(0, -2)) * 1000;
  if (raw.endsWith("m")) return Number(raw.slice(0, -1));
  return Number(raw);
}

export function latBand(lat: number): string {
  if (lat < -80 || lat >= 84) {
    throw new Error("MGRS latitude bands only cover 80S–84N");
  }
  return LAT_BANDS[Math.min(19, Math.floor((lat + 80) / 8))]!;
}

export function utmZone(lon: number): number {
  return Math.floor((lon + 180) / 6) + 1;
}

export function latLonToUtm(lat: number, lon: number): { zone: number; e: number; n: number } {
  const zone = utmZone(lon);
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const latr = (lat * Math.PI) / 180;
  const lonr = (lon * Math.PI) / 180;
  const lon0 = (((zone - 1) * 6 - 180 + 3) * Math.PI) / 180;
  const n = a / Math.sqrt(1 - e2 * Math.sin(latr) ** 2);
  const t = Math.tan(latr) ** 2;
  const c = ep2 * Math.cos(latr) ** 2;
  const aa = (lonr - lon0) * Math.cos(latr);
  const m =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * latr -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * latr) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * latr) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * latr));
  const easting =
    k0 *
      n *
      (aa +
        ((1 - t + c) * aa ** 3) / 6 +
        ((5 - 18 * t + t ** 2 + 72 * c - 58 * ep2) * aa ** 5) / 120) +
    500000.0;
  const northing =
    k0 *
    (m +
      n *
        Math.tan(latr) *
        (aa ** 2 / 2 +
          ((5 - t + 9 * c + 4 * c ** 2) * aa ** 4) / 24 +
          ((61 - 58 * t + t ** 2 + 600 * c - 330 * ep2) * aa ** 6) / 720));
  return { zone, e: easting, n: northing };
}

/** 1 km USNG / MGRS cell used in USGS LPC filenames (no spaces). */
export function usgsTileId(lat: number, lon: number): string {
  const { zone, e, n } = latLonToUtm(lat, lon);
  const colSet = (zone - 1) % 3;
  const start = (colSet * 8) % 20;
  const eIdx = Math.floor(e / 100000) - 1;
  const col = COLS[((start + eIdx) % 20 + 20) % 20]!;
  const rows = zone % 2 ? ROW_ODD : ROW_EVEN;
  const nIdx = Math.floor(n / 100000);
  const row = rows[nIdx % 20]!;
  const eKm = Math.floor(e / 1000) % 100;
  const nKm = Math.floor(n / 1000) % 100;
  return `${zone}${latBand(lat)}${col}${row}${String(eKm).padStart(2, "0")}0${String(nKm).padStart(2, "0")}0`;
}

export function destination(
  lat: number,
  lon: number,
  bearingDeg: number,
  distM: number,
): [number, number] {
  const r = 6378137.0;
  const br = (bearingDeg * Math.PI) / 180;
  const lat1 = (lat * Math.PI) / 180;
  const lon1 = (lon * Math.PI) / 180;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(distM / r) + Math.cos(lat1) * Math.sin(distM / r) * Math.cos(br),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(br) * Math.sin(distM / r) * Math.cos(lat1),
      Math.cos(distM / r) - Math.sin(lat1) * Math.sin(lat2),
    );
  return [(lat2 * 180) / Math.PI, (lon2 * 180) / Math.PI];
}

export function tilesForCircle(lat: number, lon: number, radiusM: number): string[] {
  const samples: [number, number][] = [[lat, lon]];
  const rings = Math.max(8, Math.ceil(radiusM / 250.0) * 8);
  for (let i = 0; i < rings; i++) {
    samples.push(destination(lat, lon, i * (360.0 / rings), radiusM));
  }
  const seen = new Set<string>();
  for (const [slat, slon] of samples) {
    seen.add(usgsTileId(slat, slon));
  }
  return [...seen];
}

export function circleBBox(lat: number, lon: number, radiusM: number, pad = 1.08) {
  const dist = radiusM * pad;
  const north = destination(lat, lon, 0, dist);
  const east = destination(lat, lon, 90, dist);
  const south = destination(lat, lon, 180, dist);
  const west = destination(lat, lon, 270, dist);
  return {
    west: west[1],
    south: south[0],
    east: east[1],
    north: north[0],
    widthM: dist * 2,
    heightM: dist * 2,
  };
}

export function lpcFileName(project: string, tile: string): string {
  return `USGS_LPC_${project}_${tile}.laz`;
}

export function lpcUrl(lpcLink: string, project: string, tile: string): string {
  return `${lpcLink.replace(/\/$/, "")}/LAZ/${lpcFileName(project, tile)}`;
}
