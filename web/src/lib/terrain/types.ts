export type Workunit = {
  name: string;
  id: number | null;
  project: string;
  projectId: number | null;
  ql: string | null;
  spec: string | null;
  method: string | null;
  demGsdMeters: number | null;
  horizCrs: string | null;
  vertCrs: string | null;
  geoid: string | null;
  collectStart: string | null;
  collectEnd: string | null;
  lpcCategory: string | null;
  lpcLink: string | null;
  metadataLink: string | null;
};

export type EptProbe = {
  url: string | null;
  ok: boolean;
  error?: string;
};

export type CoverageCard = {
  place: string | null;
  lat: number;
  lon: number;
  radiusM: number;
  centerTile: string;
  tiles: string[];
  tileCount: number;
  workunit: Workunit | null;
  ept: EptProbe;
  tileUrls: string[];
  inCoverage: boolean;
};

export type Heightmap = {
  cols: number;
  rows: number;
  zB64: string;
  zMin: number;
  zMax: number;
  zMean: number;
  west: number;
  south: number;
  east: number;
  north: number;
  widthM: number;
  heightM: number;
  radiusM: number;
  hillshadeJpegB64: string | null;
  source: string;
};

export type GeocodeHit = {
  label: string;
  lat: number;
  lon: number;
};
