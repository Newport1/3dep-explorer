import { lpcUrl, tilesForCircle, usgsTileId } from "./mgrs";
import { inMgrsRange, likelyUs3depRegion } from "./coverage-region";
import type { CoverageCard, EptProbe, GeocodeHit, Workunit } from "./types";

const INDEX_URL =
  "https://index.nationalmap.gov/arcgis/rest/services/3DEPElevationIndex/MapServer/24/query";
const EPT_URL = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/{workunit}/ept.json";
const USGS_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const APP_UA = "3DEP-Explorer/1.0 (USGS public 3DEP coverage lookup)";

function msToDate(ms: unknown): string | null {
  if (ms === null || ms === undefined || ms === "") return null;
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return String(ms);
  try {
    return new Date(n).toISOString().slice(0, 10);
  } catch {
    return String(ms);
  }
}

async function httpJson(url: string, timeoutMs = 20000, ua = USGS_UA): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": ua, Accept: "application/json" },
      signal: ctrl.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

async function queryWorkunit(lat: number, lon: number): Promise<Record<string, unknown> | null> {
  const params = new URLSearchParams({
    geometry: `${lon},${lat}`,
    geometryType: "esriGeometryPoint",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "*",
    returnGeometry: "false",
    f: "json",
  });
  const data = (await httpJson(`${INDEX_URL}?${params.toString()}`)) as {
    features?: Array<{ attributes?: Record<string, unknown> }>;
    error?: { message?: string };
  };
  if (data.error?.message) throw new Error(data.error.message);
  const feats = data.features ?? [];
  if (!feats.length) return null;
  return feats[0]?.attributes ?? null;
}

async function probeEpt(workunit: string): Promise<EptProbe> {
  const url = EPT_URL.replace("{workunit}", workunit);
  try {
    const body = (await httpJson(url, 12000)) as Record<string, unknown>;
    return { url, ok: Boolean(body) };
  } catch (err) {
    return { url, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function toWorkunit(raw: Record<string, unknown>): Workunit {
  return {
    name: String(raw.workunit ?? ""),
    id: raw.workunit_id == null ? null : Number(raw.workunit_id),
    project: String(raw.project ?? ""),
    projectId: raw.project_id == null ? null : Number(raw.project_id),
    ql: raw.ql == null ? null : String(raw.ql),
    spec: raw.spec == null ? null : String(raw.spec),
    method: raw.p_method == null ? null : String(raw.p_method),
    demGsdMeters: raw.dem_gsd_meters == null ? null : Number(raw.dem_gsd_meters),
    horizCrs: raw.horiz_crs == null ? null : String(raw.horiz_crs),
    vertCrs: raw.vert_crs == null ? null : String(raw.vert_crs),
    geoid: raw.geoid == null ? null : String(raw.geoid),
    collectStart: msToDate(raw.collect_start),
    collectEnd: msToDate(raw.collect_end),
    lpcCategory: raw.lpc_category == null ? null : String(raw.lpc_category),
    lpcLink: raw.lpc_link == null ? null : String(raw.lpc_link),
    metadataLink: raw.metadata_link == null ? null : String(raw.metadata_link),
  };
}

function emptyCard(lat: number, lon: number, radiusM: number): CoverageCard {
  let tiles: string[] = [];
  let centerTile = "";
  if (inMgrsRange(lat)) {
    try {
      tiles = tilesForCircle(lat, lon, radiusM);
      centerTile = usgsTileId(lat, lon);
    } catch {
      tiles = [];
      centerTile = "";
    }
  }
  return {
    place: null,
    lat,
    lon,
    radiusM,
    centerTile,
    tiles,
    tileCount: tiles.length,
    workunit: null,
    ept: { url: null, ok: false },
    tileUrls: [],
    inCoverage: false,
  };
}

export async function buildCoverageCard(
  lat: number,
  lon: number,
  radiusM: number,
): Promise<CoverageCard> {
  if (!inMgrsRange(lat) || !likelyUs3depRegion(lat, lon)) {
    return emptyCard(lat, lon, radiusM);
  }

  const wuRaw = await queryWorkunit(lat, lon);
  const wu = wuRaw ? toWorkunit(wuRaw) : null;
  const tiles = tilesForCircle(lat, lon, radiusM);
  const centerTile = usgsTileId(lat, lon);
  const ept = wu?.name ? await probeEpt(wu.name) : { url: null, ok: false };
  const tileUrls =
    wu?.lpcLink && wu.project ? tiles.map((tile) => lpcUrl(wu.lpcLink!, wu.project, tile)) : [];
  return {
    place: null,
    lat,
    lon,
    radiusM,
    centerTile,
    tiles,
    tileCount: tiles.length,
    workunit: wu,
    ept,
    tileUrls,
    inCoverage: Boolean(wu),
  };
}

export async function geocodePlace(query: string): Promise<GeocodeHit[]> {
  const q = query.trim();
  if (!q) return [];
  const url =
    "https://nominatim.openstreetmap.org/search?" +
    new URLSearchParams({
      q,
      format: "jsonv2",
      limit: "6",
      addressdetails: "0",
    }).toString();
  const data = (await httpJson(url, 12000, APP_UA)) as Array<{
    display_name?: string;
    lat?: string;
    lon?: string;
  }>;
  if (!Array.isArray(data)) return [];
  return data
    .map((hit) => ({
      label: String(hit.display_name ?? "").split(",").slice(0, 3).join(","),
      lat: Number(hit.lat),
      lon: Number(hit.lon),
    }))
    .filter((hit) => Number.isFinite(hit.lat) && Number.isFinite(hit.lon));
}
