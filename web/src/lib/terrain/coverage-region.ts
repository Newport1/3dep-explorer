/** Coarse helpers for USGS 3DEP coverage. Authoritative coverage still comes from the LPC index. */

export const OUT_OF_COVERAGE_MESSAGE =
  "USGS 3DEP lidar covers the United States and its territories. This location is outside that coverage. Pick another location on the map or search for a US place.";

export const OUT_OF_MGRS_MESSAGE =
  "This latitude is outside the range used by USGS 3DEP tile IDs. Pick another location between 80°S and 84°N.";

export function inMgrsRange(lat: number): boolean {
  return lat >= -80 && lat < 84;
}

function inBox(lat: number, lon: number, south: number, west: number, north: number, east: number): boolean {
  return lat >= south && lat <= north && lon >= west && lon <= east;
}

/** Generous boxes so border points still reach the USGS index. */
export function likelyUs3depRegion(lat: number, lon: number): boolean {
  if (inBox(lat, lon, 24.0, -125.0, 49.5, -66.0)) return true; // contiguous US
  if (inBox(lat, lon, 51.0, -180.0, 72.0, -129.0)) return true; // Alaska
  if (inBox(lat, lon, 51.0, 172.0, 54.0, 180.0)) return true; // western Aleutians
  if (inBox(lat, lon, 18.5, -161.0, 22.5, -154.5)) return true; // Hawaii
  if (inBox(lat, lon, 17.5, -67.5, 18.6, -64.5)) return true; // Puerto Rico / USVI
  if (inBox(lat, lon, 13.2, 144.5, 13.7, 145.0)) return true; // Guam
  if (inBox(lat, lon, 14.0, 144.8, 20.6, 146.1)) return true; // Northern Mariana Islands
  if (inBox(lat, lon, -14.6, -171.1, -14.1, -168.1)) return true; // American Samoa
  return false;
}
