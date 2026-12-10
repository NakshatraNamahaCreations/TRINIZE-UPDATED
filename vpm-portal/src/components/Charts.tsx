import { useState } from 'react';

/** two series over the same labels (raised and resolved per week), as lines with a soft fill under the first */
export function LineChart({ labels, series, height = 180 }: { labels: string[]; series: { name: string; color: string; values: number[] }[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 560, H = height, L = 28, R = 10, T = 10, B = 24;
  const max = Math.max(4, ...series.flatMap(s => s.values));
  const step = Math.ceil(max / 4);
  const top = step * 4;
  const x = (i: number) => L + (labels.length < 2 ? 0 : (i * (W - L - R)) / (labels.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  return (
    <div>
      <div className="row small" style={{ gap: 14, marginBottom: 6 }}>
        {series.map(s => <span key={s.name} className="row" style={{ gap: 6 }}><i style={{ width: 14, height: 3, borderRadius: 2, background: s.color, display: 'inline-block' }} />{s.name}</span>)}
        {hover != null && <span className="muted" style={{ marginLeft: 'auto' }}>{labels[hover]}: {series.map(s => `${s.name.toLowerCase()} ${s.values[hover]}`).join(', ')}</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={series.map(s => s.name).join(' and ') + ' per week'} onMouseLeave={() => setHover(null)}>
        {[0, 1, 2, 3, 4].map(k => (
          <g key={k}>
            <line x1={L} x2={W - R} y1={y(k * step)} y2={y(k * step)} stroke="#eeedf4" />
            <text x={L - 6} y={y(k * step) + 4} textAnchor="end" fontSize="10" fill="#9a98ad">{k * step}</text>
          </g>
        ))}
        {labels.map((l, i) => <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10" fill="#9a98ad">{l}</text>)}
        {series[0] && <path d={`M${x(0)},${y(0)} ` + series[0].values.map((v, i) => `L${x(i)},${y(v)}`).join(' ') + ` L${x(labels.length - 1)},${y(0)} Z`} fill={series[0].color} opacity="0.07" />}
        {series.map(s => <polyline key={s.name} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />)}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#d6d3e6" strokeDasharray="3 3" />}
        {series.map(s => s.values.map((v, i) => <circle key={s.name + i} cx={x(i)} cy={y(v)} r={hover === i ? 4 : 2.5} fill={s.color} />))}
        {labels.map((_, i) => <rect key={i} x={x(i) - (W - L - R) / labels.length / 2} y={T} width={(W - L - R) / labels.length} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} />)}
      </svg>
    </div>
  );
}

/** a ring split into parts, with the total in the middle */
export function Donut({ parts, total, label }: { parts: { color: string; n: number }[]; total: number; label: string }) {
  const r = 52, c = 2 * Math.PI * r;
  const sum = parts.reduce((a, p) => a + p.n, 0) || 1;
  let at = 0;
  return (
    <svg viewBox="0 0 140 140" width="150" height="150" role="img" aria-label={`${total} ${label}`}>
      <circle cx="70" cy="70" r={r} fill="none" stroke="#eeedf4" strokeWidth="16" />
      {parts.filter(p => p.n > 0).map((p, i) => {
        const len = (p.n / sum) * c;
        const el = <circle key={i} cx="70" cy="70" r={r} fill="none" stroke={p.color} strokeWidth="16" strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-at} transform="rotate(-90 70 70)" />;
        at += len;
        return el;
      })}
      <text x="70" y="70" textAnchor="middle" fontSize="26" fontWeight="800" fill="#17152b">{total}</text>
      <text x="70" y="90" textAnchor="middle" fontSize="11" fill="#807e95">{label}</text>
    </svg>
  );
}

export function HBars({ rows }: { rows: { label: string; n: number }[] }) {
  const max = Math.max(1, ...rows.map(r => r.n));
  return <div>{rows.map(r => <div key={r.label} className="hbar"><span className="ellipsis">{r.label}</span><div className="bar"><i style={{ width: `${(r.n / max) * 100}%` }} /></div><b style={{ textAlign: 'right' }}>{r.n}</b></div>)}</div>;
}
