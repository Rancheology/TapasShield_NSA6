import type { Rec } from '../data';
import Trend from './Trend';

// Indirect-method estimate from flue gas temperature. CO2 and air temperature are assumed, not measured.
const BASELINE = 86.5;
const FEEDWATER_TDS = 350;
const dryLoss = (flue: number) => (0.58 * Math.max(flue - 30, 0)) / 12.5;
const efficiency = (r: Rec) => {
  const flue = r.channels.TT_102?.value;
  return flue == null ? null : Math.max(40, Math.min(100 - dryLoss(flue) - 4.2 - 1.5, 95));
};

export default function Performance({ records, latest, rated }: { records: Rec[]; latest: Rec; rated: number }) {
  const eff = efficiency(latest);
  const flue = latest.channels.TT_102?.value;
  const tds = latest.channels.AT_101?.value;
  return (
    <>
      <div className="split even">
        <section className="card">
          <h3>Efficiency estimate · from flue gas temperature</h3>
          <p className={eff !== null && eff < 82 ? 'big warn' : 'big good'}>{eff === null ? 'Unavailable' : `${eff.toFixed(1)}%`}</p>
          <dl className="keep">
            <dt>Reference (assumed)</dt><dd>{BASELINE}%</dd>
            <dt>Difference</dt><dd>{eff === null ? '—' : `${(eff - BASELINE).toFixed(1)}%`}</dd>
            <dt>Dry flue gas loss</dt><dd>{flue == null ? '—' : `${dryLoss(flue).toFixed(1)}%`}</dd>
          </dl>
          <p className="muted small">Estimated from flue gas temperature. A rough shortcut: CO₂ 12.5%, air at 30 °C, fixed other losses and the reference figure are assumed, not measured.</p>
        </section>
        <section className="card">
          <h3>Water quality and cycles of concentration</h3>
          <dl className="keep wide">
            <dt>Boiler drum TDS (AT-101)</dt><dd>{tds == null ? '—' : `${tds.toFixed(0)} ppm`}</dd>
            <dt>Feedwater TDS (assumed)</dt><dd>{FEEDWATER_TDS} ppm</dd>
            <dt>Cycles of concentration</dt><dd>{tds == null ? '—' : `${(tds / FEEDWATER_TDS).toFixed(2)}x`}</dd>
            <dt>Blowdown (example limit 3500 ppm)</dt>
            <dd className={tds != null && tds > 3500 ? 'bad' : 'good'}>{tds == null ? '—' : tds > 3500 ? 'ABOVE EXAMPLE LIMIT' : 'WITHIN EXAMPLE LIMIT'}</dd>
          </dl>
        </section>
      </div>
      <div className="split thirds">
        <section className="card">
          <h3>Steam pressure</h3>
          <Trend records={records} label="Steam pressure" pick={(r) => r.channels.PT_101?.value ?? null} max={25} unit="bar" limit={rated} />
        </section>
        <section className="card">
          <h3>Flue stack temperature</h3>
          <Trend records={records} label="Flue temperature" pick={(r) => r.channels.TT_102?.value ?? null} min={150} max={350} unit="°C" />
        </section>
        <section className="card">
          <h3>Thermal efficiency (estimate)</h3>
          <Trend records={records} label="Efficiency" pick={efficiency} min={75} max={95} unit="%" />
        </section>
      </div>
    </>
  );
}
