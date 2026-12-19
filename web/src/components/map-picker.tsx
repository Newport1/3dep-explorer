import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatMeters } from "@/lib/terrain/decode";
import { cn } from "@/lib/utils";

export type Basemap = "imagery" | "topo";

const TILES: Record<Basemap, string> = {
  imagery: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  topo: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}",
};

const LABELS =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";

function lon2x(lon: number, z: number) {
  return ((lon + 180) / 360) * 2 ** z;
}
function lat2y(lat: number, z: number) {
  const s = Math.sin((lat * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z;
}
function x2lon(x: number, z: number) {
  return (x / 2 ** z) * 360 - 180;
}
function y2lat(y: number, z: number) {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

function zoomForRadius(radiusM: number) {
  if (radiusM <= 120) return 17;
  if (radiusM <= 280) return 16;
  if (radiusM <= 600) return 15;
  if (radiusM <= 1200) return 14;
  return 13;
}

function metersPerPixel(lat: number, z: number) {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;
}

const SCALE_STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000];

function scaleStep(mpp: number, targetPx: number) {
  let meters = SCALE_STEPS[0]!;
  for (const step of SCALE_STEPS) {
    if (step / mpp <= targetPx * 1.25) meters = step;
  }
  return { meters, px: meters / mpp };
}

function wrapLon(lon: number) {
  let x = lon;
  while (x > 180) x -= 360;
  while (x < -180) x += 360;
  return x;
}

function clampLat(lat: number) {
  return Math.max(-85, Math.min(85, lat));
}

export function MapPicker({
  lat,
  lon,
  radiusM,
  zoom,
  selectedLat = null,
  selectedLon = null,
  showCircle = false,
  basemap,
  onBasemap,
  onPick,
  onViewChange,
  interactive = true,
  lookFromDeg = null,
  zoomOffset = -1,
  chrome = true,
  markerRef,
  className,
}: {
  lat: number;
  lon: number;
  radiusM: number;
  zoom?: number;
  selectedLat?: number | null;
  selectedLon?: number | null;
  showCircle?: boolean;
  basemap: Basemap;
  onBasemap?: (b: Basemap) => void;
  onPick?: (lat: number, lon: number) => void;
  onViewChange?: (view: { lat: number; lon: number; zoom: number }) => void;
  interactive?: boolean;
  /** Compass bearing of the camera, degrees clockwise from north. */
  lookFromDeg?: number | null;
  zoomOffset?: number;
  chrome?: boolean;
  markerRef?: React.RefObject<HTMLSpanElement | null>;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; lat: number; lon: number; moved: boolean } | null>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const z = Math.min(18, Math.max(2, zoom ?? zoomForRadius(radiusM) + zoomOffset));
  const cx = lon2x(lon, z);
  const cy = lat2y(lat, z);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth || 800, h: el.clientHeight || 600 });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const tiles = useMemo(() => {
    const spanX = interactive ? Math.ceil(size.w / 256 / 2) + 1 : 1;
    const spanY = interactive ? Math.ceil(size.h / 256 / 2) + 1 : 1;
    const x0 = Math.floor(cx) - spanX;
    const y0 = Math.floor(cy) - spanY;
    const out: Array<{ x: number; y: number; drawX: number; key: string }> = [];
    const n = 2 ** z;
    for (let y = y0; y <= y0 + spanY * 2; y++) {
      if (y < 0 || y >= n) continue;
      for (let x = x0; x <= x0 + spanX * 2; x++) {
        const wrapped = ((x % n) + n) % n;
        out.push({ x: wrapped, y, drawX: x, key: `${z}-${wrapped}-${y}-${x}` });
      }
    }
    return { out, x0, y0, spanX, spanY };
  }, [cx, cy, interactive, size.h, size.w, z]);

  const emitView = useCallback(
    (nextLat: number, nextLon: number, nextZoom: number) => {
      onViewChange?.({ lat: clampLat(nextLat), lon: wrapLon(nextLon), zoom: nextZoom });
    },
    [onViewChange],
  );

  const pickAt = useCallback(
    (clientX: number, clientY: number) => {
      if (!interactive || !onPick) return;
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const px = clientX - r.left - r.width / 2;
      const py = clientY - r.top - r.height / 2;
      onPick(clampLat(y2lat(cy + py / 256, z)), wrapLon(x2lon(cx + px / 256, z)));
    },
    [cx, cy, interactive, onPick, z],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!interactive) return;
      drag.current = { x: e.clientX, y: e.clientY, lat, lon, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [interactive, lat, lon],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const d = drag.current;
      if (!d || !interactive) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.hypot(dx, dy) > 4) d.moved = true;
      if (!d.moved || !onViewChange) return;
      const nextLon = wrapLon(x2lon(lon2x(d.lon, z) - dx / 256, z));
      const nextLat = clampLat(y2lat(lat2y(d.lat, z) - dy / 256, z));
      emitView(nextLat, nextLon, z);
    },
    [emitView, interactive, onViewChange, z],
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const d = drag.current;
      drag.current = null;
      if (!d || d.moved) return;
      pickAt(e.clientX, e.clientY);
    },
    [pickAt],
  );

  const onWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (!interactive || !onViewChange) return;
      e.preventDefault();
      const next = Math.min(18, Math.max(2, z + (e.deltaY > 0 ? -1 : 1)));
      if (next !== z) emitView(lat, lon, next);
    },
    [emitView, interactive, lat, lon, onViewChange, z],
  );

  const mpp = metersPerPixel(lat, z);
  const rPx = radiusM / mpp;
  const scale = scaleStep(mpp, interactive ? 112 : 72);
  const tmpl = TILES[basemap];
  const showLabels = basemap === "imagery";
  const look = lookFromDeg == null ? null : ((lookFromDeg % 360) + 360) % 360;
  const wedge =
    look == null
      ? null
      : {
          x: Math.sin((look * Math.PI) / 180) * (rPx + (interactive ? 18 : 10)),
          y: -Math.cos((look * Math.PI) / 180) * (rPx + (interactive ? 18 : 10)),
        };

  const selX =
    selectedLat != null && selectedLon != null ? (lon2x(selectedLon, z) - cx) * 256 : 0;
  const selY =
    selectedLat != null && selectedLon != null ? (lat2y(selectedLat, z) - cy) * 256 : 0;
  const hasSelection = selectedLat != null && selectedLon != null;

  return (
    <div className={cn("relative h-full min-h-64 w-full overflow-hidden rounded-lg bg-muted", className)}>
      <div
        ref={ref}
        className={cn("absolute inset-0 touch-none", interactive && "cursor-grab active:cursor-grabbing")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onWheel={onWheel}
        role={interactive ? "application" : "img"}
        aria-label={interactive ? "Browse the world map" : "Circle on the basemap"}
      >
        <div
          className="absolute left-1/2 top-1/2"
          style={{
            width: 256 * (tiles.spanX * 2 + 1),
            height: 256 * (tiles.spanY * 2 + 1),
            transform: `translate(${-(cx - tiles.x0) * 256}px, ${-(cy - tiles.y0) * 256}px)`,
          }}
        >
          {tiles.out.map((t) => (
            <img
              key={t.key}
              alt=""
              draggable={false}
              src={tmpl.replace("{z}", String(z)).replace("{x}", String(t.x)).replace("{y}", String(t.y))}
              className="absolute"
              loading="lazy"
              decoding="async"
              style={{
                left: (t.drawX - tiles.x0) * 256,
                top: (t.y - tiles.y0) * 256,
                width: 256,
                height: 256,
              }}
            />
          ))}
          {showLabels
            ? tiles.out.map((t) => (
                <img
                  key={`l-${t.key}`}
                  alt=""
                  draggable={false}
                  src={LABELS.replace("{z}", String(z)).replace("{x}", String(t.x)).replace("{y}", String(t.y))}
                  className="pointer-events-none absolute"
                  loading="lazy"
                  decoding="async"
                  style={{
                    left: (t.drawX - tiles.x0) * 256,
                    top: (t.y - tiles.y0) * 256,
                    width: 256,
                    height: 256,
                  }}
                />
              ))
            : null}
        </div>
        {showCircle && hasSelection ? (
          <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
            <circle
              cx={`calc(50% + ${selX}px)`}
              cy={`calc(50% + ${selY}px)`}
              r={Math.max(6, rPx)}
              fill="rgb(183 194 200 / 0.16)"
              stroke="rgb(230 238 231 / 0.95)"
              strokeWidth="1.5"
            />
            <circle
              cx={`calc(50% + ${selX}px)`}
              cy={`calc(50% + ${selY}px)`}
              r="3"
              fill="var(--color-primary)"
            />
          </svg>
        ) : hasSelection ? (
          <span
            className="pointer-events-none absolute z-10 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary"
            style={{ left: `calc(50% + ${selX}px)`, top: `calc(50% + ${selY}px)` }}
          />
        ) : null}
        {wedge || markerRef ? (
          <span
            ref={markerRef}
            data-reach={rPx + (interactive ? 18 : 10)}
            className="pointer-events-none absolute z-10 size-0 border-x-[5px] border-b-[9px] border-x-transparent border-b-primary"
            style={
              wedge
                ? {
                    left: `calc(50% + ${wedge.x}px)`,
                    top: `calc(50% + ${wedge.y}px)`,
                    transform: `translate(-50%, -50%) rotate(${look! + 180}deg)`,
                  }
                : { left: "50%", top: "50%", opacity: 0 }
            }
          />
        ) : null}
        {showCircle && hasSelection && rPx > 28 ? (
          <>
            {(
              [
                ["N", 0, -1],
                ["E", 1, 0],
                ["S", 0, 1],
                ["W", -1, 0],
              ] as const
            ).map(([label, dx, dy]) => (
              <span
                key={label}
                className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2 font-mono text-xs font-medium text-foreground"
                style={{
                  left: `calc(50% + ${selX + dx * (rPx + 14)}px)`,
                  top: `calc(50% + ${selY + dy * (rPx + 14)}px)`,
                  textShadow: "0 1px 2px rgb(12 14 13 / 0.85)",
                }}
              >
                {label}
              </span>
            ))}
          </>
        ) : null}
      </div>

      {chrome ? (
        <div className="pointer-events-none absolute left-3 top-3 rounded-md bg-background/80 px-2 py-1 text-xs backdrop-blur-sm">
          <span className="font-medium text-foreground">N up</span>
          <span className="mx-1.5 text-muted-foreground">·</span>
          <span className="tabular-nums text-muted-foreground">z{z}</span>
          {showCircle ? (
            <>
              <span className="mx-1.5 text-muted-foreground">·</span>
              <span className="tabular-nums text-muted-foreground">Ø {formatMeters(radiusM * 2)}</span>
            </>
          ) : null}
        </div>
      ) : null}

      {chrome ? (
        <div className="pointer-events-none absolute right-3 top-3 flex flex-col items-center rounded-md bg-background/80 px-2 py-1.5 backdrop-blur-sm">
          <span className="text-xs font-medium leading-none text-foreground">N</span>
          <span className="mt-0.5 h-5 w-px bg-foreground" />
        </div>
      ) : null}

      {chrome ? (
        <div className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 flex-col items-center gap-1 rounded-md bg-background/80 px-2 py-1.5 backdrop-blur-sm">
          <div className="h-2 border-x border-b border-foreground" style={{ width: scale.px }} />
          <span className="text-xs tabular-nums text-foreground">{formatMeters(scale.meters)}</span>
        </div>
      ) : null}

      {interactive && onViewChange ? (
        <div className="absolute right-3 top-14 flex flex-col gap-1">
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => emitView(lat, lon, Math.min(18, z + 1))}
            className="h-8 w-8 rounded-sm bg-background/80 text-sm text-foreground backdrop-blur-sm"
          >
            +
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => emitView(lat, lon, Math.max(2, z - 1))}
            className="h-8 w-8 rounded-sm bg-background/80 text-sm text-foreground backdrop-blur-sm"
          >
            −
          </button>
        </div>
      ) : null}

      {interactive && onBasemap ? (
        <div className="absolute bottom-14 left-3 flex gap-1">
          {(["imagery", "topo"] as const).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => onBasemap(b)}
              className={cn(
                "h-8 rounded-sm px-2.5 text-xs font-medium uppercase tracking-wide",
                "bg-background/80 text-muted-foreground backdrop-blur-sm",
                "transition-colors duration-[var(--motion-quick)] ease-[var(--ease-out)]",
                basemap === b && "text-foreground shadow-[var(--shadow-border-hover)]",
              )}
            >
              {b}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
