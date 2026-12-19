import { fromArrayBuffer } from "geotiff";
import { inMgrsRange, likelyUs3depRegion, OUT_OF_COVERAGE_MESSAGE, OUT_OF_MGRS_MESSAGE } from "./coverage-region";
import { circleBBox } from "./mgrs";
import type { Heightmap } from "./types";

const ELEV_URL =
  "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage";
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function gridSize(radiusM: number): number {
  if (radiusM <= 200) return 72;
  if (radiusM <= 800) return 88;
  return 96;
}

function shadeSize(radiusM: number): number {
  return radiusM <= 800 ? 192 : 256;
}

async function fetchBinary(url: string, timeoutMs: number): Promise<ArrayBuffer> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "*/*" },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.arrayBuffer();
  } finally {
    clearTimeout(t);
  }
}

function bboxQuery(west: number, south: number, east: number, north: number): string {
  return `${west},${south},${east},${north}`;
}

function noneRule(): string {
  return JSON.stringify({ rasterFunction: "None" });
}

function hillshadeRule(): string {
  return JSON.stringify({ rasterFunction: "Hillshade Gray" });
}

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

export async function fetchHeightmap(lat: number, lon: number, radiusM: number): Promise<Heightmap> {
  if (!inMgrsRange(lat)) throw new Error(OUT_OF_MGRS_MESSAGE);
  if (!likelyUs3depRegion(lat, lon)) throw new Error(OUT_OF_COVERAGE_MESSAGE);
  const box = circleBBox(lat, lon, radiusM, 1.06);
  const size = gridSize(radiusM);
  const elevParams = new URLSearchParams({
    bbox: bboxQuery(box.west, box.south, box.east, box.north),
    bboxSR: "4326",
    imageSR: "4326",
    size: `${size},${size}`,
    format: "tiff",
    pixelType: "F32",
    noDataInterpretation: "esriNoDataMatchAny",
    interpolation: "RSP_BilinearInterpolation",
    renderingRule: noneRule(),
    f: "image",
  });

  const shadeParams = new URLSearchParams({
    bbox: bboxQuery(box.west, box.south, box.east, box.north),
    bboxSR: "4326",
    imageSR: "4326",
    size: `${shadeSize(radiusM)},${shadeSize(radiusM)}`,
    format: "jpg",
    interpolation: "RSP_BilinearInterpolation",
    renderingRule: hillshadeRule(),
    f: "image",
  });

  const [tiffBuf, shadeBuf] = await Promise.all([
    fetchBinary(`${ELEV_URL}?${elevParams.toString()}`, 25000),
    fetchBinary(`${ELEV_URL}?${shadeParams.toString()}`, 25000).catch(() => null),
  ]);

  const tiff = await fromArrayBuffer(tiffBuf);
  const image = await tiff.getImage();
  const rasters = (await image.readRasters()) as ArrayLike<ArrayLike<number>> & {
    width?: number;
    height?: number;
  };
  const raw = rasters[0];
  if (!raw || typeof (raw as ArrayLike<number>).length !== "number") {
    throw new Error("3DEP export did not contain an elevation band");
  }
  const src = raw as ArrayLike<number>;
  const cols = Number(rasters.width ?? image.getWidth());
  const rows = Number(rasters.height ?? image.getHeight());
  const z = new Float32Array(cols * rows);
  let zMin = Infinity;
  let zMax = -Infinity;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < z.length; i++) {
    const v = Number(src[i]);
    const ok = Number.isFinite(v) && v > -1e20 && v < 1e20 && Math.abs(v) < 9000;
    const val = ok ? v : Number.NaN;
    z[i] = val;
    if (ok) {
      zMin = Math.min(zMin, val);
      zMax = Math.max(zMax, val);
      sum += val;
      count += 1;
    }
  }
  if (!count) throw new Error(OUT_OF_COVERAGE_MESSAGE);

  const zMean = sum / count;
  for (let i = 0; i < z.length; i++) {
    if (!Number.isFinite(z[i])) z[i] = zMean;
  }

  let hillshadeJpegB64: string | null = null;
  if (shadeBuf && shadeBuf.byteLength > 32) {
    hillshadeJpegB64 = toB64(new Uint8Array(shadeBuf));
  }

  return {
    cols,
    rows,
    zB64: toB64(new Uint8Array(z.buffer)),
    zMin,
    zMax,
    zMean,
    west: box.west,
    south: box.south,
    east: box.east,
    north: box.north,
    widthM: box.widthM,
    heightM: box.heightM,
    radiusM,
    hillshadeJpegB64,
    source: "USGS 3DEP Elevation ImageServer (bare-earth DEM)",
  };
}
