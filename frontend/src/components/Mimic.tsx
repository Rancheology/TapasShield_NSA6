import type { Channel } from '../data';

/** A simple drawing of the boiler: water, steam and fire follow the readings. */
export default function Mimic({ channels, over }: { channels: Record<string, Channel>; over: boolean }) {
  const read = (key: string, digits = 0) => {
    const c = channels[key];
    return c?.value == null ? (c?.state === 'not_fitted' ? 'not fitted' : 'no signal') : `${c.value.toFixed(digits)} ${c.unit}`;
  };
  const level = channels.LT_101?.value;
  const water = 232 - ((level ?? 0) / 100) * 140;
  const low = level !== null && level !== undefined && level < 25;
  const firing = (channels.FT_101?.value ?? 0) > 0;
  const label = (x: number, y: number, name: string, key: string, digits = 0) => (
    <g>
      <rect x={x} y={y} width="132" height="44" rx="4" className={channels[key]?.state === 'ok' ? 'plate' : 'plate plate-bad'} />
      <text x={x + 10} y={y + 17} className="plate-name">{name}</text>
      <text x={x + 10} y={y + 36} className="plate-value">{read(key, digits)}</text>
    </g>
  );
  return (
    <svg viewBox="0 0 640 340" className="mimic" role="img" aria-label="Boiler diagram with live readings">
      {/* pipes */}
      <path d="M300 74V34H620" className="pipe" />
      {firing && <path d="M300 74V34H620" className="flow" />}
      <path d="M452 190H640" className="pipe" />
      {/* drum */}
      <clipPath id="drum"><rect x="150" y="74" width="302" height="176" rx="70" /></clipPath>
      <rect x="150" y="74" width="302" height="176" rx="70" className="shell-fill" />
      {level != null && (
        <rect clipPath="url(#drum)" x="150" y={water} width="302" height={250 - water} className={low ? 'water water-low' : 'water'} />
      )}
      <rect x="150" y="74" width="302" height="176" rx="70" className={over ? 'shell shell-bad' : 'shell'} />
      <line x1="156" y1={232 - 35} x2="186" y2={232 - 35} className="low-mark" />
      <text x="192" y={232 - 31} className="plate-name">low-water mark</text>
      <text x="301" y="150" className="drum-text">{level == null ? 'level unknown' : `water ${level.toFixed(0)}%`}</text>
      {/* furnace */}
      <rect x="190" y="262" width="222" height="56" rx="6" className="furnace" />
      {firing && [230, 272, 314, 356].map((x, i) => (
        <path key={x} className="flame" style={{ animationDelay: `${i * 0.13}s` }}
          d={`M${x} 310c-16-4-14-22 0-40 3 12 20 16 17 30-2 8-8 10-17 10z`} />
      ))}
      {label(8, 68, 'Water TDS', 'AT_101')}
      {label(8, 148, 'Water level', 'LT_101')}
      {label(8, 262, 'Flue gas', 'TT_102')}
      {label(470, 52, 'Steam flow', 'FT_101')}
      {label(470, 120, 'Steam temp', 'TT_101')}
      {label(560 - 90, 262, 'Flue O₂', 'AT_102', 1)}
    </svg>
  );
}
