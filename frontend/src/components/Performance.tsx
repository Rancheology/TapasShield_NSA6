import type { Rec } from '../data';
import Trend from './Trend';

// Stack loss by the Siegert formula: loss % = K x (flue - air) / CO2 %, with CO2 = CO2max x (21 - O2) / 21.
// K and CO2max are the usual fuel-oil values. Fuel, air temperature and the other losses are assumed.
const BASELINE = 86.5;
const FEEDWATER_TDS = 350;
const SIEGERT_K = 0.58;
const CO2_MAX = 15.7;
const AIR_C = 30;
const ASSUMED_CO2 = 12.5; // used only when there is no O2 reading
const co2 = (r: Rec) => {
  const o2 = r.channels.AT_102?.value;
  return o2 == null ? ASSUMED_CO2 : (CO2_MAX * (21 - o2)) / 21;
};
const dryLoss = (r: Rec) => {
  const flue = r.channels.TT_102?.value;
  const o2 = r.channels.AT_102?.value;
  // A cold flue or nearly fresh air means the burner is off: there is no efficiency to estimate.
  if (flue == null || flue < 100 || (o2 != null && o2 > 18)) return null;
  return (SIEGERT_K * (flue - AIR_C)) / co2(r);
};
const efficiency = (r: Rec) => {
  const loss = dryLoss(r);
  return loss == null ? null : Math.max(40, Math.min(100 - loss - 4.2 - 1.5, 95));
};

export default function Performance({ records, latest, rated }: { records: Rec[]; latest: Rec; rated: number }) {
  const eff = efficiency(latest);
  const loss = dryLoss(latest);
  const flue = latest.channels.TT_102?.value;
  const o2 = latest.channels.AT_102?.value;
  const tds = latest.channels.AT_101?.value;
  return (
    <>
      <div className="split even">
        <section className="card">
          <h3>Efficiency estimate · from flue gas {o2 == null ? 'temperature' : 'temperature and oxygen'}</h3>
          <p className={eff !== null && eff < 82 ? 'big warn' : 'big good'}>{eff === null ? 'Unavailable' : `${eff.toFixed(1)}%`}</p>
          <dl className="keep">
            <dt>Reference (assumed)</dt><dd>{BASELINE}%</dd>
            <dt>Difference</dt><dd>{eff === null ? '—' : `${(eff - BASELINE).toFixed(1)}%`}</dd>
            <dt>Dry flue gas loss</dt><dd>{loss == null ? '—' : `${loss.toFixed(1)}%`}</dd>
            <dt>Flue gas temperature</dt><dd>{flue == null ? '—' : `${flue.toFixed(0)} °C`}</dd>
            <dt>Flue gas oxygen</dt><dd>{o2 == null ? '—' : `${o2.toFixed(1)}%`}</dd>
            <dt>CO₂ {o2 == null ? '(assumed)' : '(worked out from O₂)'}</dt><dd>{co2(latest).toFixed(1)}%</dd>
          </dl>
          <p className="muted small">An estimate by the Siegert formula from the flue gas sensors. Fuel oil, air at {AIR_C} °C, the other losses and the reference figure are assumed, not measured.{eff === null && ' No figure while the burner is off or the flue reading is missing.'}</p>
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
          <Trend records={records} label="Efficiency" pick={efficiency} min={80} max={88} unit="%" />
        </section>
      </div>
    </>
  );
}
