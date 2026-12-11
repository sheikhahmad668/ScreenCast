'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download } from 'lucide-react';
import { api, getAccessToken } from '@/lib/api';
import { downloadWithAuth } from '@/lib/mutate';
import { Alert, Button, Card, CardTitle, PageHeader, Select, Skeleton } from '@/components/ui';

const tip = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 12 };
const axis = { fill: 'var(--muted)', fontSize: 11 };

export default function AnalyticsPage() {
  const [days, setDays] = useState(30);
  // Whole UTC days, so the range (and the cache key) is stable while the page is open.
  const today = new Date();
  const to = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1));
  const from = new Date(to.getTime() - days * 86_400_000);
  const qs = `from=${from.toISOString()}&to=${to.toISOString()}`;
  const q = useQuery({ queryKey: ['report', days], queryFn: () => api(`/analytics/report?${qs}`) });
  const [err, setErr] = useState<string | null>(null);
  const r = q.data;
  const data = (r?.days ?? []).map((d: any) => ({ ...d, label: d.day.slice(5) }));
  return (
    <>
      <PageHeader title="Analytics" description="Delivery and playback reported by your own screens."
        actions={<>
          <Select aria-label="Date range" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></Select>
          <Button variant="outline" onClick={() => downloadWithAuth(`/analytics/report?${qs}&format=csv`, `screencast-report-${days}d.csv`, getAccessToken()).catch((e) => setErr(e.message))}><Download className="size-4" />Export CSV</Button>
        </>} />
      {err && <div className="mb-3"><Alert>{err}</Alert></div>}
      {q.isError ? <Alert title="Could not load the report">{(q.error as Error).message}</Alert> : q.isLoading || !r ? <Skeleton className="h-96" /> : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[['Broadcasts started', r.totals.broadcasts], ['Confirmed playbacks', r.totals.confirmedPlayback], ['Failed deliveries', r.totals.failed], ['Screen playback hours', r.totals.playbackHours]].map(([l, v]) => (
              <Card key={l as string}><p className="text-sm text-muted">{l}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{Number(v).toLocaleString()}</p></Card>
            ))}
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardTitle>Screen deliveries per day</CardTitle>
              <div className="mb-2 flex gap-4 text-xs text-muted">
                <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-[#2563EB]" />Confirmed playback</span>
                <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-[#EF4444]" />Failed</span>
              </div>
              <div className="h-56" role="img" aria-label="Confirmed and failed screen deliveries per day">
                <ResponsiveContainer>
                  <BarChart data={data} margin={{ left: -20, right: 8, top: 8 }} barGap={2}>
                    <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} minTickGap={16} />
                    <YAxis allowDecimals={false} tick={axis} tickLine={false} axisLine={false} />
                    <Tooltip cursor={{ fill: 'rgba(100,116,139,.08)' }} contentStyle={tip} />
                    <Bar dataKey="confirmedPlayback" name="Confirmed playback" fill="#2563EB" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="failed" name="Failed" fill="#EF4444" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card>
              <CardTitle>Screens reporting playback per day</CardTitle>
              <div className="h-56" role="img" aria-label="Distinct screens reporting playback per day">
                <ResponsiveContainer>
                  <LineChart data={data} margin={{ left: -20, right: 8, top: 8 }}>
                    <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} minTickGap={16} />
                    <YAxis allowDecimals={false} tick={axis} tickLine={false} axisLine={false} />
                    <Tooltip cursor={{ stroke: 'var(--muted)', strokeDasharray: '3 3' }} contentStyle={tip} />
                    <Line dataKey="screensReporting" name="Screens" stroke="#2563EB" strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card>
              <CardTitle>Failures by reason</CardTitle>
              {!r.failures.length ? <p className="text-sm text-muted">No failed deliveries in this period.</p> : (
                <ul className="space-y-2 text-sm">
                  {r.failures.map((f: any) => {
                    const max = Math.max(...r.failures.map((x: any) => x.count));
                    return (
                      <li key={f.code}>
                        <div className="flex justify-between"><span className="font-mono text-xs">{f.code}</span><span className="tabular-nums">{f.count}</span></div>
                        <div className="mt-1 h-1.5 rounded-full bg-slate-500/10"><div className="h-full rounded-full bg-[#EF4444]" style={{ width: `${(f.count / max) * 100}%` }} /></div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
            <Card className="overflow-x-auto">
              <CardTitle>Top screens by playback time</CardTitle>
              {!r.topScreens.length ? <p className="text-sm text-muted">No playback sessions recorded in this period.</p> : (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs uppercase text-muted"><tr><th className="py-1">Screen</th><th>Name</th><th className="text-right">Hours</th><th className="text-right">Sessions</th></tr></thead>
                  <tbody>{r.topScreens.map((t: any) => <tr key={t.deviceId} className="border-t border-line"><td className="py-1.5 font-mono text-xs"><a className="text-brand" href={`/screens/${t.deviceId}`}>{t.screenCode}</a></td><td>{t.name}</td><td className="text-right tabular-nums">{t.playbackHours}</td><td className="text-right tabular-nums">{t.sessions}</td></tr>)}</tbody>
                </table>
              )}
            </Card>
          </div>
          <p className="mt-4 text-xs text-muted">{r.note}</p>
          <details className="mt-2 text-sm"><summary className="cursor-pointer text-muted">Table view</summary>
            <table className="mt-2 w-full text-xs"><thead className="text-left text-muted"><tr><th>Day</th><th>Broadcasts</th><th>Targets</th><th>Delivered</th><th>Confirmed</th><th>Failed</th><th>Screens reporting</th></tr></thead>
              <tbody>{r.days.map((d: any) => <tr key={d.day} className="border-t border-line tabular-nums"><td className="py-1">{d.day}</td><td>{d.broadcasts}</td><td>{d.targets}</td><td>{d.delivered}</td><td>{d.confirmedPlayback}</td><td>{d.failed}</td><td>{d.screensReporting}</td></tr>)}</tbody></table>
          </details>
        </>
      )}
    </>
  );
}
