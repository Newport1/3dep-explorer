export function formatLatLon(lat: number, lon: number): string {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(5)}° ${ns}  ${Math.abs(lon).toFixed(5)}° ${ew}`;
}

export function parseTarget(raw: string): { lat: number; lon: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const parts = trimmed.split(/[,\s]+/).filter(Boolean);
  if (parts.length >= 2) {
    const lat = Number(parts[0]);
    const lon = Number(parts[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon };
    }
  }
  return null;
}

export const RADIUS_PRESETS = [
  { label: "100 m", value: 100 },
  { label: "250 m", value: 250 },
  { label: "500 m", value: 500 },
  { label: "750 m", value: 750 },
  { label: "1 km", value: 1000 },
  { label: "2 km", value: 2000 },
] as const;

export const DEFAULT_RADIUS_M = 500;
export const DEFAULT_MAX_TILES = 4;

/** Neutral world camera. Not a survey location. */
export const WORLD_VIEW = {
  lat: 20,
  lon: 0,
  zoom: 2,
} as const;
