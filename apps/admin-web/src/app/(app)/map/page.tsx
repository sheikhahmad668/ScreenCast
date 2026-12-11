'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { FeatureCollection } from 'geojson';
import world from 'world-atlas/countries-110m.json';
import { api } from '@/lib/api';
import { Card, PageHeader, Select, Skeleton } from '@/components/ui';

const W = 960;
const H = 500;
const COLORS = { online: '#22C55E', playing: '#2563EB', error: '#EF4444', offline: '#64748B' } as const;
type Kind = keyof typeof COLORS;
const kindOf = (s: { connection: string; playbackState: string }): Kind => (s.connection !== 'ONLINE' ? 'offline' : s.playbackState === 'ERROR' ? 'error' : s.playbackState === 'PLAYING' ? 'playing' : 'online');
const LABEL: Record<Kind, string> = { playing: 'Playing', online: 'Online, idle', error: 'Error', offline: 'Offline' };

export default function MapPage() {
  const q = useQuery({ queryKey: ['locations'], queryFn: () => api('/analytics/locations'), refetchInterval: 30_000 });
  const [filter, setFilter] = useState<'all' | Kind>('all');
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);
  const { land, projection } = useMemo(() => {
    const land = feature(world as never, (world as any).objects.countries) as unknown as FeatureCollection;
    const projection = geoNaturalEarth1().fitSize([W, H], land);
    return { land, projection };
  }, []);
  const path = useMemo(() => geoPath(projection), [projection]);

  // Above a few thousand screens, aggregate into 1-degree cells so the map stays responsive at 100k.
  const points = useMemo(() => {
    const screens = (q.data?.screens ?? []).filter((s: any) => filter === 'all' || kindOf(s) === filter);
    const aggregate = screens.length > 3000;
    const cells = new Map<string, { lat: number; lng: number; count: number; kinds: Record<Kind, number>; names: string[] }>();
    for (const s of screens) {
      const key = aggregate ? `${Math.round(s.lat)}|${Math.round(s.lng)}` : s.id;
      const c = cells.get(key) ?? { lat: aggregate ? Math.round(s.lat) : s.lat, lng: aggregate ? Math.round(s.lng) : s.lng, count: 0, kinds: { online: 0, playing: 0, error: 0, offline: 0 }, names: [] as string[] };
      c.count++;
      c.kinds[kindOf(s)]++;
      if (c.names.length < 3) c.names.push(`${s.screenCode} ${s.name}${s.city ? `, ${s.city}` : ''}`);
      cells.set(key, c);
    }
    return { aggregate, cells: [...cells.values()] };
  }, [q.data, filter]);

  const counts = useMemo(() => {
    const c: Record<Kind, number> = { online: 0, playing: 0, error: 0, offline: 0 };
    for (const s of q.data?.screens ?? []) c[kindOf(s)]++;
    return c;
  }, [q.data]);

  return (
    <>
      <PageHeader title="Global Screen Map" description="Screens placed at the coordinates an administrator entered. Locations are never inferred from IP addresses or tracked."
        actions={<Select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value as never)}><option value="all">All located screens</option>{(Object.keys(LABEL) as Kind[]).map((k) => <option key={k} value={k}>{LABEL[k]}</option>)}</Select>} />
      <Card className="relative p-2">
        {q.isLoading ? <Skeleton className="aspect-[96/50] w-full" /> : (
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`World map with ${q.data?.screens.length ?? 0} located screens`} onMouseLeave={() => setHover(null)}>
            <path d={path({ type: 'Sphere' } as never) ?? ''} fill="var(--surface-2, rgba(100,116,139,.06))" />
            {land.features.map((f, i) => <path key={i} d={path(f) ?? ''} fill="rgba(100,116,139,.22)" stroke="var(--surface)" strokeWidth={0.5} />)}
            {points.cells.map((c, i) => {
              const p = projection([c.lng, c.lat]);
              if (!p) return null;
              const dominant = (Object.keys(c.kinds) as Kind[]).sort((a, b) => c.kinds[b] - c.kinds[a])[0];
              const color = c.kinds.error ? COLORS.error : COLORS[dominant];
              const r = points.aggregate ? Math.min(14, 3 + Math.sqrt(c.count)) : 4.5;
              const text = points.aggregate ? `${c.count} screens near ${c.lat}°, ${c.lng}° · ${c.kinds.playing} playing, ${c.kinds.online} idle, ${c.kinds.error} error, ${c.kinds.offline} offline` : `${c.names[0]} · ${LABEL[dominant]}`;
              return (
                <g key={i} onMouseEnter={() => setHover({ x: p[0], y: p[1], text })}>
                  <circle cx={p[0]} cy={p[1]} r={r + 6} fill="transparent" />
                  <circle cx={p[0]} cy={p[1]} r={r} fill={color} fillOpacity={0.85} stroke="var(--surface)" strokeWidth={2} />
                </g>
              );
            })}
          </svg>
        )}
        {hover && (
          <div className="pointer-events-none absolute z-10 max-w-xs rounded-lg border border-line bg-[var(--surface)] px-2.5 py-1.5 text-xs shadow-lg" style={{ left: `calc(${(hover.x / W) * 100}% + 12px)`, top: `calc(${(hover.y / H) * 100}% - 8px)` }}>{hover.text}</div>
        )}
      </Card>
      <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
        {(Object.keys(LABEL) as Kind[]).map((k) => <span key={k} className="flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: COLORS[k] }} />{LABEL[k]} <b className="tabular-nums">{counts[k]}</b></span>)}
        <span className="ml-auto text-muted">{q.data?.withoutLocation ?? 0} screens have no coordinates. Add them on each <Link className="text-brand" href="/screens">screen&apos;s page</Link>.</span>
      </div>
      {points.aggregate && <p className="mt-1 text-xs text-muted">Large fleet: nearby screens are combined into one circle per 1° area; circle size grows with the count.</p>}
    </>
  );
}
