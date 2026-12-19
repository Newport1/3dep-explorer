import type { ReactNode } from "react";
import { useState } from "react";
import { Check, Copy, Download, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { OUT_OF_COVERAGE_MESSAGE } from "@/lib/terrain/coverage-region";
import { DEFAULT_MAX_TILES } from "@/lib/terrain/places";
import { formatMeters } from "@/lib/terrain/decode";
import type { CoverageCard as Coverage } from "@/lib/terrain/types";

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <span className="text-muted-foreground">{k}</span>
      <span className="max-w-[62%] truncate text-right font-mono text-xs tabular-nums text-foreground">
        {v}
      </span>
    </div>
  );
}

export function CoverageCard({
  card,
  loading,
  error,
}: {
  card: Coverage | null;
  loading: boolean;
  error: string | null;
}) {
  const [copied, setCopied] = useState(false);
  const wu = card?.workunit;

  async function copyUrls() {
    if (!card?.tileUrls.length) return;
    await navigator.clipboard.writeText(card.tileUrls.join("\n"));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  function downloadMeta() {
    if (!card) return;
    const blob = new Blob([JSON.stringify(card, null, 2) + "\n"], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${card.place ?? "point"}-${Math.round(card.radiusM)}m.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (loading && !card) {
    return (
      <div className="rounded-xl bg-card p-4 shadow-[var(--shadow-border)]">
        <div className="mb-3 h-3 w-24 rounded-sm bg-muted" />
        <div className="space-y-2">
          <div className="h-3 w-full rounded-sm bg-muted" />
          <div className="h-3 w-5/6 rounded-sm bg-muted" />
          <div className="h-3 w-2/3 rounded-sm bg-muted" />
        </div>
      </div>
    );
  }

  if (error && !card) {
    return (
      <div className="rounded-xl bg-card p-4 text-sm text-warn shadow-[var(--shadow-border)]">
        Coverage lookup failed. {error} Pick another location and try again.
      </div>
    );
  }

  if (!card) return null;

  const over = card.tileCount > DEFAULT_MAX_TILES;

  return (
    <section className="rounded-xl bg-card p-4 shadow-[var(--shadow-border)]">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium tracking-tight">Coverage</h2>
        {wu ? (
          <Badge variant="ok">LPC</Badge>
        ) : (
          <Badge variant="warn">No workunit</Badge>
        )}
      </div>

      {!wu ? (
        <p className="text-sm text-muted-foreground">{OUT_OF_COVERAGE_MESSAGE}</p>
      ) : (
        <div className="text-sm">
          <Row k="Dataset" v={wu.name} />
          <Row k="Project" v={wu.project} />
          <Row
            k="EPT"
            v={card.ept.ok ? "published" : "not published"}
          />
          <Row
            k="CRS"
            v={`EPSG:${wu.horizCrs ?? "—"} / EPSG:${wu.vertCrs ?? "—"}${wu.geoid ? ` ${wu.geoid}` : ""}`}
          />
          <Row k="QL" v={wu.ql ?? "—"} />
          <Row k="Spec" v={wu.spec ?? "—"} />
          <Row k="Method" v={wu.method ?? "—"} />
          <Row
            k="Collected"
            v={
              wu.collectStart && wu.collectEnd
                ? `${wu.collectStart} – ${wu.collectEnd}`
                : "—"
            }
          />
          <Row
            k="LPC tiles"
            v={`${card.tileCount} × 1 km  (${card.centerTile})`}
          />
          <Row k="Radius" v={formatMeters(card.radiusM)} />
        </div>
      )}

      {over ? (
        <p className="mt-3 text-xs text-warn">
          {card.tileCount} tiles touch this circle (CLI abort is {DEFAULT_MAX_TILES}). Shrink the
          radius or copy URLs anyway.
        </p>
      ) : null}

      {card.tiles.length ? (
        <ul className="mt-3 flex flex-wrap gap-1">
          {card.tiles.map((t) => (
            <li
              key={t}
              className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs tabular-nums text-muted-foreground"
            >
              {t}
            </li>
          ))}
        </ul>
      ) : null}

      {wu ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={copyUrls}
            disabled={!card.tileUrls.length}
          >
            {copied ? <Check /> : <Copy />}
            {copied ? "Copied" : "Copy LAZ URLs"}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={downloadMeta}>
            <Download />
            metadata.json
          </Button>
          {wu.lpcLink ? (
            <Button type="button" variant="ghost" size="sm" asChild>
              <a href={wu.lpcLink} target="_blank" rel="noreferrer">
                <ExternalLink />
                LPC tree
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}
      {card.ept.url ? (
        <p className="mt-3 truncate font-mono text-xs text-muted-foreground" title={card.ept.url}>
          EPT {card.ept.ok ? "ok" : "missing"} · {card.ept.url}
        </p>
      ) : null}
    </section>
  );
}
