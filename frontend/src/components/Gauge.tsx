const MAX = 25; // PT-101 span, bar
const point = (bar: number, r: number) => {
  const a = ((-225 + (Math.min(Math.max(bar, 0), MAX) / MAX) * 270) * Math.PI) / 180;
  return [110 + r * Math.cos(a), 110 + r * Math.sin(a)];
};
const arc = (from: number, to: number) => {
  const [x1, y1] = point(from, 84);
  const [x2, y2] = point(to, 84);
  return `M${x1} ${y1}A84 84 0 ${((to - from) / MAX) * 270 > 180 ? 1 : 0} 1 ${x2} ${y2}`;
};

export default function Gauge({ value, rated }: { value: number | null; rated: number }) {
  const over = value !== null && value > rated;
  const [nx, ny] = point(value ?? 0, 70);
  return (
    <svg viewBox="0 0 220 194" className="gauge" role="img"
      aria-label={value === null ? 'Steam pressure unavailable' : `Steam pressure ${value.toFixed(1)} bar, limit ${rated} bar`}>
      <path d={arc(0, rated)} className="arc-ok" />
      <path d={arc(rated, MAX)} className="arc-bad" />
      {[0, 5, 10, 15, 20, 25].map((n) => {
        const [x, y] = point(n, 64);
        return <text key={n} x={x} y={y + 4} className="tick">{n}</text>;
      })}
      {value !== null && <line x1="110" y1="110" x2={nx} y2={ny} className="needle" />}
      <circle cx="110" cy="110" r="7" className="hub" />
      <text x="110" y="162" className={over ? 'gauge-value bad' : 'gauge-value'}>{value === null ? '—' : value.toFixed(1)}</text>
      <text x="110" y="182" className="tick">bar · limit {rated}</text>
    </svg>
  );
}
