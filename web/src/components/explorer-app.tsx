import { Globe, Mountain, Search } from "lucide-react";
import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { CoverageCard } from "@/components/coverage-card";
import { MapPicker } from "@/components/map-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { geocodeQuery, queryCoverage } from "@/lib/terrain/coverage.functions";
import {
  inMgrsRange,
  likelyUs3depRegion,
  OUT_OF_COVERAGE_MESSAGE,
  OUT_OF_MGRS_MESSAGE,
} from "@/lib/terrain/coverage-region";
import { fetchTerrainPreview } from "@/lib/terrain/heightmap.functions";
import { formatMeters } from "@/lib/terrain/decode";
import {
  DEFAULT_RADIUS_M,
  RADIUS_PRESETS,
  WORLD_VIEW,
  formatLatLon,
  parseTarget,
} from "@/lib/terrain/places";
import type { CoverageCard as Coverage, GeocodeHit, Heightmap } from "@/lib/terrain/types";
import { cn } from "@/lib/utils";

const TerrainViewer = lazy(() =>
  import("@/components/terrain-viewer").then((m) => ({ default: m.TerrainViewer })),
);

type View = "map" | "terrain";
type Basemap = "imagery" | "topo";
type Mode = "browse" | "3dep";

function zoomForRadius(radiusM: number) {
  if (radiusM <= 120) return 17;
  if (radiusM <= 280) return 16;
  if (radiusM <= 600) return 15;
  if (radiusM <= 1200) return 14;
  return 13;
}

export function ExplorerApp() {
  const [mode, setMode] = useState<Mode>("browse");
  const [viewLat, setViewLat] = useState<number>(WORLD_VIEW.lat);
  const [viewLon, setViewLon] = useState<number>(WORLD_VIEW.lon);
  const [zoom, setZoom] = useState<number>(WORLD_VIEW.zoom);
  const [selectedLat, setSelectedLat] = useState<number | null>(null);
  const [selectedLon, setSelectedLon] = useState<number | null>(null);
  const [radiusM, setRadiusM] = useState(DEFAULT_RADIUS_M);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<GeocodeHit[]>([]);
  const [view, setView] = useState<View>("map");
  const [basemap, setBasemap] = useState<Basemap>("imagery");
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [covLoading, setCovLoading] = useState(false);
  const [covError, setCovError] = useState<string | null>(null);
  const [terrain, setTerrain] = useState<Heightmap | null>(null);
  const [terLoading, setTerLoading] = useState(false);
  const [terError, setTerError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const previewKey = useRef<string | null>(null);
  const coverageKey = useRef<string | null>(null);

  const selected = selectedLat != null && selectedLon != null;

  function reset3depResults() {
    setCoverage(null);
    setCovError(null);
    setCovLoading(false);
    setTerrain(null);
    setTerError(null);
    setTerLoading(false);
    previewKey.current = null;
    coverageKey.current = null;
  }

  function enter3dep() {
    setMode("3dep");
    setView("map");
    setStatus("3DEP mode is on. Click the map or search a location to check coverage.");
  }

  function exit3dep() {
    setMode("browse");
    setView("map");
    setSelectedLat(null);
    setSelectedLon(null);
    setViewLat(WORLD_VIEW.lat);
    setViewLon(WORLD_VIEW.lon);
    setZoom(WORLD_VIEW.zoom);
    setQuery("");
    reset3depResults();
    setStatus(null);
    setHits([]);
  }

  async function loadCoverage(lat: number, lon: number, nextR = radiusM) {
    const k = `${lat.toFixed(5)},${lon.toFixed(5)},${nextR}`;
    coverageKey.current = k;
    setCovLoading(true);
    setCovError(null);
    setCoverage(null);
    try {
      if (!inMgrsRange(lat)) {
        if (coverageKey.current !== k) return;
        setCovError(OUT_OF_MGRS_MESSAGE);
        setStatus(OUT_OF_MGRS_MESSAGE);
        return;
      }
      if (!likelyUs3depRegion(lat, lon)) {
        if (coverageKey.current !== k) return;
        setCoverage({
          place: null,
          lat,
          lon,
          radiusM: nextR,
          centerTile: "",
          tiles: [],
          tileCount: 0,
          workunit: null,
          ept: { url: null, ok: false },
          tileUrls: [],
          inCoverage: false,
        });
        setStatus(null);
        return;
      }
      const card = await queryCoverage({ data: { lat, lon, radiusM: nextR } });
      if (coverageKey.current !== k) return;
      setCoverage(card);
      setStatus(null);
    } catch (err) {
      if (coverageKey.current !== k) return;
      setCovError(err instanceof Error ? err.message : "Coverage lookup failed. Try another location.");
    } finally {
      if (coverageKey.current === k) setCovLoading(false);
    }
  }

  async function loadTerrain() {
    if (selectedLat == null || selectedLon == null) return;
    const k = `${selectedLat.toFixed(5)},${selectedLon.toFixed(5)},${radiusM}`;
    previewKey.current = k;
    setTerLoading(true);
    setTerError(null);
    setView("terrain");
    try {
      if (!inMgrsRange(selectedLat) || !likelyUs3depRegion(selectedLat, selectedLon)) {
        throw new Error(!inMgrsRange(selectedLat) ? OUT_OF_MGRS_MESSAGE : OUT_OF_COVERAGE_MESSAGE);
      }
      const map = await fetchTerrainPreview({
        data: { lat: selectedLat, lon: selectedLon, radiusM },
      });
      if (previewKey.current !== k) return;
      setTerrain(map);
    } catch (err) {
      if (previewKey.current !== k) return;
      setTerError(err instanceof Error ? err.message : "DEM preview failed. Try another location.");
    } finally {
      if (previewKey.current === k) setTerLoading(false);
    }
  }

  function selectPoint(lat: number, lon: number, fetch3dep: boolean) {
    setSelectedLat(lat);
    setSelectedLon(lon);
    setViewLat(lat);
    setViewLon(lon);
    setQuery(`${lat.toFixed(5)}, ${lon.toFixed(5)}`);
    setHits([]);
    if (fetch3dep) {
      setZoom((z) => Math.max(z, zoomForRadius(radiusM)));
      setTerrain(null);
      setTerError(null);
      void loadCoverage(lat, lon, radiusM);
    }
  }

  function onMapPick(lat: number, lon: number) {
    if (mode === "3dep") {
      selectPoint(lat, lon, true);
      return;
    }
    setSelectedLat(lat);
    setSelectedLon(lon);
    setViewLat(lat);
    setViewLon(lon);
    setQuery(`${lat.toFixed(5)}, ${lon.toFixed(5)}`);
    setHits([]);
  }

  async function onSearch(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseTarget(query);
    if (parsed) {
      if (mode === "3dep") selectPoint(parsed.lat, parsed.lon, true);
      else {
        setViewLat(parsed.lat);
        setViewLon(parsed.lon);
        setZoom((z) => Math.max(z, 10));
        setSelectedLat(parsed.lat);
        setSelectedLon(parsed.lon);
        setHits([]);
      }
      return;
    }
    try {
      const found = await geocodeQuery({ data: { q: query } });
      setHits(found);
      if (found[0]) {
        if (mode === "3dep") selectPoint(found[0].lat, found[0].lon, true);
        else {
          setViewLat(found[0].lat);
          setViewLon(found[0].lon);
          setZoom((z) => Math.max(z, 10));
          setSelectedLat(found[0].lat);
          setSelectedLon(found[0].lon);
        }
      } else {
        setStatus("No matching place. Try a different search or click the map.");
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Search failed. Try coordinates such as 38.8895, -77.0353.");
    }
  }

  function onRadius(next: number) {
    setRadiusM(next);
    if (mode === "3dep" && selectedLat != null && selectedLon != null) {
      setTerrain(null);
      void loadCoverage(selectedLat, selectedLon, next);
    }
  }

  const subtitle = useMemo(() => {
    if (mode === "browse") {
      return "Browse the world map. Enter 3DEP mode, then pick a location to fetch USGS coverage for that area only.";
    }
    if (!selected) return "Click the map or search a place. Coverage and DEM tiles load only for the selected area.";
    if (coverage && !coverage.inCoverage) {
      return "This location is outside USGS 3DEP coverage. Search or click another spot in the United States.";
    }
    return "Coverage is limited to the selected circle. Preview terrain to sample the 3DEP DEM for this box.";
  }, [coverage, mode, selected]);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-3 lg:px-6">
        <div>
          <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
            USGS 3DEP · on demand
          </p>
          <h1 className="text-xl font-medium tracking-tight text-balance">3DEP Explorer</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant={mode === "3dep" ? "default" : "secondary"}
            onClick={() => (mode === "3dep" ? exit3dep() : enter3dep())}
            aria-pressed={mode === "3dep"}
          >
            <Globe />
            {mode === "3dep" ? "Exit 3DEP mode" : "Enter 3DEP mode"}
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="order-2 flex w-full shrink-0 flex-col gap-4 overflow-y-auto border-t border-border p-4 lg:order-1 lg:w-80 lg:border-t-0 lg:border-r lg:p-5">
          <form onSubmit={onSearch} className="flex gap-2">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Place, or lat lon"
              aria-label="Search place or coordinates"
            />
            <Button type="submit" size="icon" variant="secondary" aria-label="Search">
              <Search />
            </Button>
          </form>
          {hits.length > 1 ? (
            <ul className="rounded-md bg-muted p-1">
              {hits.map((h) => (
                <li key={`${h.lat},${h.lon}`}>
                  <button
                    type="button"
                    className="w-full rounded-sm px-2 py-2 text-left text-xs text-muted-foreground hover:bg-background hover:text-foreground"
                    onClick={() =>
                      mode === "3dep"
                        ? selectPoint(h.lat, h.lon, true)
                        : (setViewLat(h.lat),
                          setViewLon(h.lon),
                          setZoom((z) => Math.max(z, 10)),
                          setSelectedLat(h.lat),
                          setSelectedLon(h.lon),
                          setHits([]))
                    }
                  >
                    {h.label}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="rounded-md bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {mode === "browse"
              ? "World view. Drag to pan, scroll to zoom. No 3DEP requests run in this mode."
              : "3DEP mode. Select a point to query coverage for that circle only."}
          </div>

          {mode === "3dep" ? (
            <div>
              <div className="mb-2 flex items-baseline justify-between">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Radius</p>
                <p className="font-mono text-xs tabular-nums text-foreground">{formatMeters(radiusM)}</p>
              </div>
              <div className="flex flex-wrap gap-1">
                {RADIUS_PRESETS.map((r) => (
                  <button
                    key={r.value}
                    type="button"
                    onClick={() => onRadius(r.value)}
                    className={cn(
                      "h-9 rounded-sm px-2.5 text-xs transition-colors duration-[var(--motion-quick)] ease-[var(--ease-out)]",
                      radiusM === r.value
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {selected ? (
            <div className="rounded-md bg-muted px-3 py-2 font-mono text-xs tabular-nums">
              {formatLatLon(selectedLat!, selectedLon!)}
            </div>
          ) : (
            <div className="rounded-md bg-muted px-3 py-2 font-mono text-xs tabular-nums text-muted-foreground">
              No location selected
            </div>
          )}

          {mode === "3dep" ? (
            <Button
              type="button"
              onClick={() => void loadTerrain()}
              disabled={terLoading || !selected || covLoading || coverage?.inCoverage === false}
            >
              <Mountain />
              {terLoading ? "Sampling DEM…" : "Preview terrain"}
            </Button>
          ) : null}

          <Separator />
          <p className="text-pretty text-xs leading-relaxed text-muted-foreground">{subtitle}</p>
          {status ? <p className="text-pretty text-xs leading-relaxed text-warn">{status}</p> : null}
          {mode === "3dep" ? (
            <CoverageCard card={coverage} loading={covLoading} error={covError} />
          ) : null}
        </aside>

        <main className="order-1 flex min-h-[18rem] flex-1 flex-col p-3 lg:order-2 lg:min-h-0 lg:p-4">
          <div className="mb-3 flex items-center gap-1 self-start rounded-md bg-muted p-1">
            {(["map", "terrain"] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => {
                  if (v === "terrain" && mode !== "3dep") return;
                  setView(v);
                }}
                disabled={v === "terrain" && (mode !== "3dep" || !terrain)}
                className={cn(
                  "h-9 rounded-sm px-3 text-xs font-medium capitalize transition-colors duration-[var(--motion-quick)] ease-[var(--ease-out)]",
                  view === v ? "bg-background text-foreground" : "text-muted-foreground hover:text-foreground",
                  v === "terrain" && (mode !== "3dep" || !terrain) && "opacity-40",
                )}
              >
                {v}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 [&>*]:h-full">
            {view === "map" ? (
              <MapPicker
                lat={viewLat}
                lon={viewLon}
                zoom={zoom}
                radiusM={radiusM}
                selectedLat={selectedLat}
                selectedLon={selectedLon}
                showCircle={mode === "3dep" && selected}
                basemap={basemap}
                onBasemap={setBasemap}
                onPick={onMapPick}
                onViewChange={({ lat, lon, zoom: nextZoom }) => {
                  setViewLat(lat);
                  setViewLon(lon);
                  setZoom(nextZoom);
                }}
              />
            ) : (
              <Suspense
                fallback={
                  <div className="flex h-full min-h-64 items-center justify-center text-sm text-muted-foreground">
                    Loading viewer…
                  </div>
                }
              >
                <TerrainViewer
                  map={terrain}
                  loading={terLoading}
                  error={terError}
                  lat={selectedLat ?? viewLat}
                  lon={selectedLon ?? viewLon}
                  basemap={basemap}
                />
              </Suspense>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
