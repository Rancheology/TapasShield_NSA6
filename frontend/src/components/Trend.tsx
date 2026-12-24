import type { Rec } from '../data';
import { when } from '../words';

/** Pressure over the latest records, oldest on the left. Gaps in the line are missing readings. */
export default function Trend({ records, rated }: { records: Rec[]; rated: number }) {
  const rows = records.slice().reverse();
  const x = (i: number) => 36 + (i / Math.max(rows.length - 1, 1)) * 940;
  const y = (v: number) => 190 - (v / 25) * 176;
  let path = '';
  let pen = 'M';
  rows.forEach((r, i) => {
    const v = r.channels.PT_101?.value;
    if (v == null) { pen = 'M'; return; }
    path += `${pen}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = 'L';
  });
  return (
    <figure className="trend">
      <svg viewBox="0 0 990 200" role="img" aria-label="Steam pressure over the latest records">
        {[0, 5, 10, 15, 20, 25].map((n) => (
          <g key={n}>
            <line x1="36" x2="976" y1={y(n)} y2={y(n)} className="grid" />
            <text x="28" y={y(n) + 4} className="tick" style={{ textAnchor: 'end' }}>{n}</text>
          </g>
        ))}
        <rect x="36" y={y(25)} width="940" height={y(rated) - y(25)} className="zone-bad" />
        <line x1="36" x2="976" y1={y(rated)} y2={y(rated)} className="limit" />
        {rows.map((r, i) => (r.altered || r.alarms.some((a) => a.safety)) && (
          <rect key={r.seq} x={x(i) - 2} y="192" width="4" height="8" className="mark-bad" />
        ))}
        <path d={path} className="line" />
      </svg>
      <figcaption>
        <span>{rows.length ? when(rows[0].ts) : ''}</span>
        <span>red line: {rated} bar limit</span>
        <span>{rows.length ? when(rows[rows.length - 1].ts) : ''}</span>
      </figcaption>
    </figure>
  );
}
