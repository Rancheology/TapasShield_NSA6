import type { Channel } from '../data';

// Where things sit in the drawing (viewBox units).
const SHELL = 'M222 118H536C566 118 582 160 582 220S566 322 536 322H222C192 322 176 280 176 220S192 118 222 118Z';
const waterY = (level: number) => 262 - (Math.min(Math.max(level, 0), 100) / 100) * 125;
const TUBE_ROWS = [226, 244];

/**
 * Cutaway of a horizontal fire-tube boiler. Water, fire, steam and smoke follow the readings.
 * An illustration, not a drawing of any particular boiler.
 */
export default function Mimic({ channels, over }: { channels: Record<string, Channel>; over: boolean }) {
  const value = (key: string) => channels[key]?.value ?? null;
  const read = (key: string, digits = 0) => {
    const v = value(key);
    return v === null ? (channels[key]?.state === 'not_fitted' ? 'not fitted' : 'no signal') : `${v.toFixed(digits)} ${channels[key].unit}`;
  };
  const level = value('LT_101');
  const water = level === null ? null : waterY(level);
  const low = level !== null && level < 25;
  const steaming = (value('FT_101') ?? 0) > 0;
  const pressure = value('PT_101');
  const needle = ((-135 + (Math.min(pressure ?? 0, 25) / 25) * 270) * Math.PI) / 180;

  const callout = (x: number, y: number, name: string, key: string, to: string, digits = 0, bad = false) => (
    <g>
      <path d={`M${x < 300 ? x + 122 : x} ${y + 23}${to}`} className="leader" />
      <rect x={x} y={y} width="122" height="46" rx="4" className={bad || channels[key]?.state !== 'ok' ? 'plate plate-bad' : 'plate'} />
      <text x={x + 10} y={y + 18} className="plate-name">{name}</text>
      <text x={x + 10} y={y + 37} className="plate-value">{read(key, digits)}</text>
    </g>
  );

  return (
    <div className="scroll">
      <svg viewBox="0 0 780 390" className="mimic" role="img" aria-label="Cutaway drawing of the boiler with live readings">
        <defs>
          <linearGradient id="metal" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="m-light" /><stop offset="0.45" className="m-mid" /><stop offset="1" className="m-dark" />
          </linearGradient>
          <linearGradient id="wet" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="w-top" /><stop offset="1" className="w-bottom" />
          </linearGradient>
          <clipPath id="inside"><path d={SHELL} /></clipPath>
        </defs>

        <line x1="96" x2="700" y1="366" y2="366" className="floor" />
        {/* saddles */}
        <path d="M232 318h66l12 48h-90zM462 318h66l12 48h-90z" className="steel" />

        {/* chimney and rear smoke box */}
        <rect x="600" y="62" width="30" height="190" fill="url(#metal)" className="edge" />
        <rect x="594" y="54" width="42" height="10" rx="2" className="steel" />
        <rect x="574" y="196" width="60" height="112" rx="6" fill="url(#metal)" className="edge" />
        {[0, 1, 2].map((i) => <circle key={i} cx="615" cy="44" r="9" className="smoke" style={{ animationDelay: `${i * 0.9}s` }} />)}

        {/* steam outlet */}
        <path d="M458 120V60H566V22H700" className="pipe-edge" />
        <path d="M458 120V60H566V22H700" className="pipe" />
        {steaming && <path d="M458 120V60H566V22H700" className="flow" />}
        <path d="M444 76l28 20v-20l-28 20z" className="steel edge" />
        <path d="M458 76V62M446 62h24" className="stem" />

        {/* safety valve */}
        <path d="M356 118V96h24v22" fill="url(#metal)" className="edge" />
        <path d="M356 96l4-20h16l4 20zM368 76V64" className="valve" />
        <text x="368" y="56" className="small-label">safety valve</text>

        {/* pressure gauge on the shell */}
        <path d="M286 120V94" className="stem" />
        <circle cx="286" cy="76" r="21" className={over ? 'dial dial-bad' : 'dial'} />
        {pressure !== null && <line x1="286" y1="76" x2={286 + 15 * Math.sin(needle)} y2={76 - 15 * Math.cos(needle)} className="needle-s" />}
        <circle cx="286" cy="76" r="2.5" className="hub" />

        {/* shell, cut open */}
        <path d={SHELL} className="steam-space" />
        <g clipPath="url(#inside)">
          {water !== null && (
            <g className="level" style={{ transform: `translateY(${water}px)` }}>
              <rect x="170" y="0" width="420" height="220" fill="url(#wet)" />
              <path d="M150 0q15-5 30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0" className="surface" />
              {steaming && [230, 290, 345, 405, 450, 520].map((x, i) => (
                <circle key={x} cx={x} cy="60" r="3.5" className="bubble" style={{ animationDelay: `${i * 0.37}s` }} />
              ))}
            </g>
          )}
          {steaming && [250, 330, 420, 500].map((x, i) => (
            <path key={x} d={`M${x} ${(water ?? 220) - 6}c-10-12 10-18 0-32`} className="wisp" style={{ animationDelay: `${i * 0.6}s` }} />
          ))}
        </g>
        {/* smoke tubes and furnace tube */}
        {TUBE_ROWS.map((y) => (
          <g key={y}>
            <line x1="204" x2="580" y1={y} y2={y} className={water !== null && low && y < water ? 'tube tube-dry' : 'tube'} />
            {steaming && <line x1="204" x2="580" y1={y} y2={y} className="hot" />}
          </g>
        ))}
        <rect x="190" y="262" width="392" height="40" rx="14" className="furnace" />
        {steaming && [['flame', 'M190 282c34-30 70-10 108-12-22 8-8 14 14 12-30 14-84 24-122 0z'], ['flame core', 'M190 282c24-16 42-6 66-7-16 6-8 9 4 8-20 9-48 14-70-1z']].map(([cls, d]) => (
          <path key={cls} d={d} className={cls} />
        ))}
        <path d={SHELL} className={over ? 'shell shell-bad' : 'shell'} />
        {[232, 300, 456, 524].map((x) => <line key={x} x1={x} x2={x} y1="120" y2="128" className="rivet" />)}

        {/* burner */}
        <rect x="140" y="260" width="40" height="44" rx="6" fill="url(#metal)" className="edge" />
        <circle cx="160" cy="282" r="9" className="steel edge" />
        <text x="160" y="322" className="small-label">burner</text>

        {/* water gauge glass */}
        <path d="M184 150H158M184 250H158" className="stem" />
        <rect x="150" y="137" width="14" height="125" rx="3" className="glass" />
        {water !== null && <rect x="152" y={water} width="10" height={260 - Math.min(water, 260)} className={low ? 'glass-water low' : 'glass-water'} />}
        <path d={`M144 ${waterY(25)}h26`} className="low-mark" />
        <text x="141" y={waterY(25) + 4} className="small-label end">low</text>

        {callout(1, 40, 'Pressure', 'PT_101', 'H265 76', 1, over)}
        {callout(1, 130, 'Water level', 'LT_101', 'L150 170', 0, low)}
        {callout(1, 196, 'Water TDS', 'AT_101', 'L206 196')}
        {callout(650, 40, 'Steam flow', 'FT_101', 'H638V22')}
        {callout(650, 112, 'Steam temp', 'TT_101', 'L520 150')}
        {callout(650, 220, 'Flue gas', 'TT_102', 'L630 243')}
        {callout(650, 290, 'Flue O₂', 'AT_102', 'L622 290', 1)}
        <text x="390" y="386" className="small-label">Illustration of a fire-tube boiler, not to scale</text>
      </svg>
    </div>
  );
}
