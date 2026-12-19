import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { MapPicker, type Basemap } from "@/components/map-picker";
import { decodeF32, formatElev, formatMeters } from "@/lib/terrain/decode";
import type { Heightmap } from "@/lib/terrain/types";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";

type ColorMode = "elevation" | "shade";

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

function compassName(bearing: number) {
  const i = Math.round((((bearing % 360) + 360) % 360) / 45) % 8;
  return COMPASS[i]!;
}

const VERT = /* glsl */ `
varying vec2 vUv;
varying float vZ;
varying vec2 vXZ;
uniform float uExag;
uniform float uMean;
void main() {
  vUv = uv;
  vZ = position.y + uMean;
  vXZ = position.xz;
  vec3 p = vec3(position.x, position.y * uExag, position.z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying float vZ;
varying vec2 vXZ;
uniform vec2 uZ;
uniform float uRadius;
uniform float uHasShade;
uniform sampler2D uShade;
uniform float uMode;
vec3 ramp(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 a = vec3(0.14, 0.24, 0.32);
  vec3 b = vec3(0.28, 0.42, 0.38);
  vec3 c = vec3(0.62, 0.62, 0.52);
  vec3 d = vec3(0.78, 0.76, 0.70);
  if (t < 0.33) return mix(a, b, t / 0.33);
  if (t < 0.66) return mix(b, c, (t - 0.33) / 0.33);
  return mix(c, d, (t - 0.66) / 0.34);
}
void main() {
  if (length(vXZ) > uRadius) discard;
  float t = (vZ - uZ.x) / max(uZ.y - uZ.x, 0.001);
  vec3 col = ramp(t);
  if (uHasShade > 0.5) {
    float s = texture2D(uShade, vUv).r;
    col *= mix(0.35, 1.18, s);
  }
  if (uMode > 0.5) {
    float s = uHasShade > 0.5 ? texture2D(uShade, vUv).r : t;
    col = vec3(s);
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

function TerrainMesh({
  map,
  exagRef,
  mode,
  invalidateRef,
}: {
  map: Heightmap;
  exagRef: React.RefObject<number>;
  mode: ColorMode;
  invalidateRef: React.RefObject<(() => void) | null>;
}) {
  const matRef = useRef<THREE.ShaderMaterial>(null);
  const z = useMemo(() => decodeF32(map.zB64), [map.zB64]);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const { cols, rows, widthM, heightM, zMean } = map;
    const stride = Math.max(1, Math.ceil(Math.max(cols, rows) / 80));
    const cCount = Math.floor((cols - 1) / stride) + 1;
    const rCount = Math.floor((rows - 1) / stride) + 1;
    const positions = new Float32Array(cCount * rCount * 3);
    const uvs = new Float32Array(cCount * rCount * 2);
    const indices: number[] = [];
    for (let row = 0; row < rCount; row++) {
      for (let col = 0; col < cCount; col++) {
        const srcCol = Math.min(cols - 1, col * stride);
        const srcRow = Math.min(rows - 1, row * stride);
        const i = row * cCount + col;
        const src = srcRow * cols + srcCol;
        const x = (srcCol / Math.max(cols - 1, 1) - 0.5) * widthM;
        const zz = (srcRow / Math.max(rows - 1, 1) - 0.5) * heightM;
        positions[i * 3] = x;
        positions[i * 3 + 1] = z[src]! - zMean;
        positions[i * 3 + 2] = zz;
        uvs[i * 2] = srcCol / Math.max(cols - 1, 1);
        uvs[i * 2 + 1] = 1 - srcRow / Math.max(rows - 1, 1);
      }
    }
    for (let row = 0; row < rCount - 1; row++) {
      for (let col = 0; col < cCount - 1; col++) {
        const a = row * cCount + col;
        const b = a + 1;
        const c = (row + 1) * cCount + col;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }, [map, z]);

  const shade = useMemo(() => {
    if (!map.hillshadeJpegB64) return null;
    const tex = new THREE.TextureLoader().load(`data:image/jpeg;base64,${map.hillshadeJpegB64}`, () => {
      invalidateRef.current?.();
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }, [invalidateRef, map.hillshadeJpegB64]);

  const uniforms = useMemo(() => {
    const fallback = new THREE.DataTexture(new Uint8Array([220, 220, 220, 255]), 1, 1);
    fallback.needsUpdate = true;
    return {
      uExag: { value: exagRef.current },
      uMean: { value: map.zMean },
      uZ: { value: new THREE.Vector2(map.zMin, map.zMax) },
      uRadius: { value: map.radiusM },
      uHasShade: { value: shade ? 1 : 0 },
      uShade: { value: shade ?? fallback },
      uMode: { value: mode === "shade" ? 1 : 0 },
    };
  }, [map.radiusM, map.zMax, map.zMean, map.zMin, shade]);

  useFrame(() => {
    const u = matRef.current?.uniforms.uExag;
    if (u && u.value !== exagRef.current) u.value = exagRef.current;
  });

  useEffect(() => {
    const u = matRef.current?.uniforms;
    if (!u) return;
    u.uMode.value = mode === "shade" ? 1 : 0;
    u.uHasShade.value = shade ? 1 : 0;
    if (shade) u.uShade.value = shade;
    invalidateRef.current?.();
  }, [invalidateRef, mode, shade]);

  useEffect(() => {
    return () => {
      geo.dispose();
      shade?.dispose();
    };
  }, [geo, shade]);

  return (
    <mesh geometry={geo}>
      <shaderMaterial
        ref={matRef}
        vertexShader={VERT}
        fragmentShader={FRAG}
        uniforms={uniforms}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}

function NorthMark({
  radius,
  zSpan,
  exagRef,
}: {
  radius: number;
  zSpan: number;
  exagRef: React.RefObject<number>;
}) {
  const ref = useRef<THREE.Mesh>(null);
  const len = radius * 0.7;
  useFrame(() => {
    const mesh = ref.current;
    if (!mesh) return;
    mesh.position.y = zSpan * exagRef.current + Math.max(4, radius * 0.02);
  });
  return (
    <mesh ref={ref} position={[0, zSpan * exagRef.current + 4, -len * 0.35]} rotation={[Math.PI / 2, 0, 0]}>
      <cylinderGeometry args={[Math.max(0.8, radius * 0.003), Math.max(0.8, radius * 0.003), len, 5]} />
      <meshBasicMaterial color="#e6eee7" />
    </mesh>
  );
}

function InvalidateBridge({ api }: { api: React.RefObject<(() => void) | null> }) {
  const invalidate = useThree((s) => s.invalidate);
  api.current = invalidate;
  return null;
}

function PoseTracker({
  roseRef,
  headingRef,
  scaleRef,
  scaleLabelRef,
  markerRef,
}: {
  roseRef: React.RefObject<HTMLDivElement | null>;
  headingRef: React.RefObject<HTMLParagraphElement | null>;
  scaleRef: React.RefObject<HTMLDivElement | null>;
  scaleLabelRef: React.RefObject<HTMLSpanElement | null>;
  markerRef: React.RefObject<HTMLSpanElement | null>;
}) {
  const cam = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const scratch = useMemo(() => ({ north: new THREE.Vector3(), a: new THREE.Vector3() }), []);
  const lastScale = useRef("");

  useFrame(() => {
    scratch.a.set(0, 0, 0).project(cam);
    scratch.north.set(0, 8, -80).project(cam);
    const ang = (Math.atan2(scratch.north.x - scratch.a.x, scratch.north.y - scratch.a.y) * 180) / Math.PI;
    if (roseRef.current) roseRef.current.style.transform = `rotate(${ang}deg)`;

    const bearing = (Math.atan2(cam.position.x, -cam.position.z) * 180) / Math.PI;
    const wrapped = (bearing + 360) % 360;
    const elev = (Math.atan2(cam.position.y, Math.hypot(cam.position.x, cam.position.z)) * 180) / Math.PI;
    if (headingRef.current) {
      headingRef.current.textContent = `From ${compassName(wrapped)} · ${Math.round(elev)}° up`;
    }

    const marker = markerRef.current;
    if (marker) {
      const reach = Number(marker.dataset.reach || "24");
      const x = Math.sin((wrapped * Math.PI) / 180) * reach;
      const y = -Math.cos((wrapped * Math.PI) / 180) * reach;
      marker.style.left = `calc(50% + ${x}px)`;
      marker.style.top = `calc(50% + ${y}px)`;
      marker.style.transform = `translate(-50%, -50%) rotate(${wrapped + 180}deg)`;
      marker.style.opacity = "1";
    }

    const persp = cam as THREE.PerspectiveCamera;
    const dist = Math.max(1, cam.position.length());
    const mpp = (2 * dist * Math.tan(((persp.fov || 42) * Math.PI) / 360)) / Math.max(size.height, 1);
    const steps = [20, 50, 100, 200, 500, 1000, 2000];
    let chosen = steps[0]!;
    for (const step of steps) {
      if (step / mpp < 140) chosen = step;
    }
    const label = formatMeters(chosen);
    if (label !== lastScale.current) {
      lastScale.current = label;
      if (scaleRef.current) scaleRef.current.style.width = `${Math.max(28, chosen / mpp)}px`;
      if (scaleLabelRef.current) scaleLabelRef.current.textContent = label;
    }
  });

  return null;
}

function Scene({
  map,
  exagRef,
  mode,
  roseRef,
  headingRef,
  scaleRef,
  scaleLabelRef,
  markerRef,
  invalidateRef,
}: {
  map: Heightmap;
  exagRef: React.RefObject<number>;
  mode: ColorMode;
  roseRef: React.RefObject<HTMLDivElement | null>;
  headingRef: React.RefObject<HTMLParagraphElement | null>;
  scaleRef: React.RefObject<HTMLDivElement | null>;
  scaleLabelRef: React.RefObject<HTMLSpanElement | null>;
  markerRef: React.RefObject<HTMLSpanElement | null>;
  invalidateRef: React.RefObject<(() => void) | null>;
}) {
  const dist = Math.max(map.radiusM * 2.4, 80);
  return (
    <>
      <color attach="background" args={["#0c0e0d"]} />
      <ambientLight intensity={0.85} />
      <TerrainMesh map={map} exagRef={exagRef} mode={mode} invalidateRef={invalidateRef} />
      <NorthMark radius={map.radiusM} zSpan={map.zMax - map.zMean} exagRef={exagRef} />
      <PoseTracker
        roseRef={roseRef}
        headingRef={headingRef}
        scaleRef={scaleRef}
        scaleLabelRef={scaleLabelRef}
        markerRef={markerRef}
      />
      <InvalidateBridge api={invalidateRef} />
      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        minDistance={30}
        maxDistance={dist * 3}
        maxPolarAngle={Math.PI * 0.49}
        target={[0, 0, 0]}
      />
    </>
  );
}

export function TerrainViewer({
  map,
  loading,
  error,
  lat,
  lon,
  basemap,
}: {
  map: Heightmap | null;
  loading: boolean;
  error: string | null;
  lat: number;
  lon: number;
  basemap: Basemap;
}) {
  const [mounted, setMounted] = useState(false);
  const [exag, setExag] = useState(3);
  const [mode, setMode] = useState<ColorMode>("elevation");
  const exagRef = useRef(3);
  const roseRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLParagraphElement>(null);
  const scaleRef = useRef<HTMLDivElement>(null);
  const scaleLabelRef = useRef<HTMLSpanElement>(null);
  const markerRef = useRef<HTMLSpanElement>(null);
  const invalidateRef = useRef<(() => void) | null>(null);
  useEffect(() => setMounted(true), []);

  const dist = map ? Math.max(map.radiusM * 2.4, 80) : 200;
  const radiusM = map?.radiusM ?? 500;

  return (
    <div className="relative h-full min-h-64 w-full overflow-hidden rounded-lg bg-background">
      {mounted && map ? (
        <Canvas
          frameloop="demand"
          dpr={[1, 1.25]}
          camera={{ position: [dist * 0.55, dist * 0.42, dist * 0.7], fov: 42, near: 1, far: 8000 }}
          gl={{ antialias: false, alpha: false, powerPreference: "high-performance", stencil: false }}
        >
          <Scene
            map={map}
            exagRef={exagRef}
            mode={mode}
            roseRef={roseRef}
            headingRef={headingRef}
            scaleRef={scaleRef}
            scaleLabelRef={scaleLabelRef}
            markerRef={markerRef}
            invalidateRef={invalidateRef}
          />
        </Canvas>
      ) : (
        <div className="flex h-full min-h-64 items-center justify-center px-6 text-center text-sm text-muted-foreground">
          {loading
            ? "Sampling USGS 3DEP DEM…"
            : error
              ? error
              : "Select a covered location in 3DEP mode, then preview terrain."}
        </div>
      )}

      {map ? (
        <>
          <div className="absolute left-3 top-3 max-w-56 rounded-md bg-background/80 px-3 py-2 text-xs backdrop-blur-sm">
            <div className="font-medium text-foreground">Bare-earth DEM</div>
            <p ref={headingRef} className="mt-1 text-foreground">
              From SE · 34° up
            </p>
            <div className="mt-1 tabular-nums text-muted-foreground">
              Z {formatElev(map.zMin)} – {formatElev(map.zMax)}
            </div>
            <div className="tabular-nums text-muted-foreground">Ø {formatMeters(radiusM * 2)}</div>
          </div>
          <div
            ref={roseRef}
            className="pointer-events-none absolute top-24 right-3 flex size-14 items-center justify-center rounded-full bg-background/80 backdrop-blur-sm"
          >
            <span className="absolute top-1 text-xs font-medium text-foreground">N</span>
            <span className="absolute bottom-1 text-xs text-muted-foreground">S</span>
            <span className="absolute left-1.5 text-xs text-muted-foreground">W</span>
            <span className="absolute right-1.5 text-xs text-muted-foreground">E</span>
            <span className="h-7 w-px bg-foreground" />
          </div>
          <div className="absolute top-3 right-3 flex flex-col gap-1">
            {(["elevation", "shade"] as const).map((m) => (
              <Button
                key={m}
                type="button"
                size="sm"
                variant={mode === m ? "default" : "secondary"}
                onClick={() => setMode(m)}
                className="capitalize"
              >
                {m}
              </Button>
            ))}
          </div>
          <div className="absolute bottom-16 left-3 h-28 w-40 overflow-hidden rounded-md shadow-[var(--shadow-border)]">
            <MapPicker
              lat={lat}
              lon={lon}
              radiusM={radiusM}
              selectedLat={lat}
              selectedLon={lon}
              showCircle
              basemap={basemap}
              interactive={false}
              zoomOffset={-2}
              chrome={false}
              markerRef={markerRef}
              className="min-h-0"
            />
          </div>
          <div className="pointer-events-none absolute right-3 bottom-16 flex flex-col items-end gap-1 rounded-md bg-background/80 px-2 py-1.5 backdrop-blur-sm">
            <div ref={scaleRef} className="h-2 border-x border-b border-foreground" style={{ width: 96 }} />
            <span ref={scaleLabelRef} className="text-xs tabular-nums text-foreground">
              100 m
            </span>
          </div>
          <div className="absolute right-3 bottom-3 left-3 flex items-center gap-3 rounded-md bg-background/80 px-3 py-2 backdrop-blur-sm">
            <span className="w-16 shrink-0 text-xs tracking-wide text-muted-foreground uppercase">
              Z × {exag.toFixed(1)}
            </span>
            <Slider
              min={1}
              max={8}
              step={0.1}
              value={[exag]}
              onValueChange={(v) => {
                const n = v[0] ?? 3;
                exagRef.current = n;
                setExag(n);
                invalidateRef.current?.();
              }}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}
