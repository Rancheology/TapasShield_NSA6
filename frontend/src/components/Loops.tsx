import type { Rec } from '../data';
import { SHORT, tag } from '../words';

// Converter input and span of each loop, as wired on the board and in the firmware.
const WIRING: Record<string, [tap: string, span: string]> = {
  PT_101: ['U1 ADS1115 · AIN0', '0-25 bar'], TT_101: ['U1 ADS1115 · AIN1', '0-350 °C'],
  TT_102: ['U1 ADS1115 · AIN2', '0-500 °C'], FT_101: ['U1 ADS1115 · AIN3', '0-5000 kg/h'],
  AT_101: ['U2 ADS1115 · AIN0', '0-5000 ppm'], LT_101: ['U2 ADS1115 · AIN1', '0-100 %'],
  AT_102: ['U2 ADS1115 · AIN2', '0-25 %'],
};

const STATUS: Record<string, string> = {
  ok: 'NORMAL LOOP', open_loop: 'LOOP CUT / OPEN', over_range: 'OVER RANGE', no_data: 'NO READING', not_fitted: 'NOT FITTED',
};

export default function Loops({ latest }: { latest: Rec }) {
  return (
    <section className="card">
      <h3>4-20 mA current loops and ADS1115 front end</h3>
      <p className="muted small formula">150 Ω 0.1% shunts · PGA ±4.096 V · V = I × 0.150 · counts = V / 4.096 × 32767 (volts and counts calculated from the signed mA)</p>
      {latest.altered && <p className="bad">Values hidden because the stored record was changed.</p>}
      <div className="loops">
        {Object.entries(latest.channels).map(([key, c]) => {
          const alarm = latest.alarms.some((a) => a.channel === key);
          const volts = c.ma === null ? null : c.ma * 0.15;
          return (
            <article key={key} className={alarm ? 'loop loop-bad' : 'loop'}>
              <header>
                <b>{tag(key)}</b><span>{SHORT[key]}</span>
                <em data-state={c.state}>{STATUS[c.state]}</em>
              </header>
              <small className="tap">{WIRING[key][0]}</small>
              <div className="readout">
                <strong>{c.ma === null || c.state === 'not_fitted' ? '—' : c.ma.toFixed(2)} <small>mA</small></strong>
                <span>{c.value === null ? 'Unavailable' : `${c.value} ${c.unit}`}<small>Span {WIRING[key][1]}</small></span>
              </div>
              <div className="bar" aria-hidden="true">
                <i style={{ width: `${Math.min(Math.max(((c.ma ?? 0) / 24) * 100, 0), 100)}%` }} />
              </div>
              <footer>
                <span>Shunt {volts === null ? '—' : `${volts.toFixed(4)} V`}</span>
                <span>ADC {volts === null ? '—' : `${Math.round((volts / 4.096) * 32767)} counts`}</span>
              </footer>
            </article>
          );
        })}
      </div>
    </section>
  );
}
