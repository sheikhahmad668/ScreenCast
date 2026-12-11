'use client';
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

/** Status colors are reserved for state; every slice is also named in the legend with its count. */
export const STATUS_COLORS: Record<string, string> = {
  Playing: '#22C55E',
  Ready: '#2563EB',
  Paused: '#F59E0B',
  Buffering: '#06B6D4',
  Error: '#EF4444',
  Offline: '#64748B',
};

export function StatusDonut({ data }: { data: { name: string; value: number }[] }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const shown = data.filter((d) => d.value > 0);
  return (
    <div className="flex flex-col items-center gap-5">
      <div className="relative size-44 shrink-0" role="img" aria-label={`Screen status: ${data.map((d) => `${d.name} ${d.value}`).join(', ')}`}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={shown.length ? shown : [{ name: 'None', value: 1 }]} dataKey="value" innerRadius="70%" outerRadius="100%" paddingAngle={shown.length > 1 ? 2 : 0} stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}>
              {(shown.length ? shown : [{ name: 'None' }]).map((d) => (
                <Cell key={d.name} fill={STATUS_COLORS[d.name] ?? 'rgba(100,116,139,.25)'} />
              ))}
            </Pie>
            {shown.length > 0 && <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 12 }} />}
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <p className="text-2xl font-semibold tabular-nums">{total}</p>
            <p className="text-xs text-muted">screens</p>
          </div>
        </div>
      </div>
      <ul className="grid w-full grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {data.map((d) => (
          <li key={d.name} className="flex items-center gap-2">
            <span className="size-2.5 rounded-sm" style={{ background: STATUS_COLORS[d.name] }} aria-hidden />
            <span className="flex-1 text-muted">{d.name}</span>
            <span className="font-medium tabular-nums">{d.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TrendArea({ data }: { data: { label: string; value: number }[] }) {
  return (
    <div className="h-48" role="img" aria-label="Screens reporting health per hour, last 24 hours">
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ left: -20, right: 8, top: 8 }}>
          <defs>
            <linearGradient id="trend" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#2563EB" stopOpacity={0.35} />
              <stop offset="1" stopColor="#2563EB" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: 'var(--muted)', fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} tickLine={false} axisLine={false} />
          <Tooltip cursor={{ stroke: 'var(--muted)', strokeDasharray: '3 3' }} contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 12 }} formatter={(v) => [v, 'Screens online']} />
          <Area type="monotone" dataKey="value" stroke="#2563EB" strokeWidth={2} fill="url(#trend)" dot={false} activeDot={{ r: 4, stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
