import type { Rec } from '../data';

/** One figure over the latest records, oldest on the left. Gaps in the line are missing readings. */
const clock = (ts: number) => (ts ? new Date(ts * 1000).toLocaleTimeString() : 'time unknown');

export default function Trend({ records, pick, min = 0, max, unit, limit, label }:
  { records: Rec[]; pick: (r: Rec) => number | null; min?: number; max: number; unit: string; limit?: number; label: string }) {
  const rows = records.slice().reverse();
  const x = (i: number) => 40 + (i / Math.max(rows.length - 1, 1)) * 430;
  const y = (v: number) => 190 - ((Math.min(Math.max(v, min), max) - min) / (max - min)) * 176;
  let path = '';
  let pen = 'M';
  rows.forEach((r, i) => {
    const v = pick(r);
    if (v == null) { pen = 'M'; return; }
    path += `${pen}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = 'L';
  });
  return (
    <figure className="trend">
      <svg viewBox="0 0 480 200" role="img" aria-label={`${label} over the latest records`}>
        {[0, 1, 2, 3, 4].map((i) => min + ((max - min) * i) / 4).map((n) => (
          <g key={n}>
            <line x1="40" x2="470" y1={y(n)} y2={y(n)} className="grid" />
            <text x="34" y={y(n) + 4} className="tick" style={{ textAnchor: 'end' }}>{Math.round(n)}</text>
          </g>
        ))}
        {limit !== undefined && <rect x="40" y={y(max)} width="430" height={y(limit) - y(max)} className="zone-bad" />}
        {limit !== undefined && <line x1="40" x2="470" y1={y(limit)} y2={y(limit)} className="limit" />}
        {rows.map((r, i) => (r.altered || r.alarms.some((a) => a.safety)) && (
          <rect key={r.seq} x={x(i) - 1.5} y="192" width="3" height="8" className="mark-bad" />
        ))}
        <path d={path} className="line" />
      </svg>
      <figcaption>
        <span>{rows.length ? clock(rows[0].ts) : ''}</span>
        <span>{unit}{limit !== undefined && ` · limit ${limit}`}</span>
        <span>{rows.length ? clock(rows[rows.length - 1].ts) : ''}</span>
      </figcaption>
    </figure>
  );
}
