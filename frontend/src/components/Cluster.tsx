import { useEffect, useState } from 'react';
import { getJson, type Boiler } from '../data';

/** How a regulator could see many boilers. Only the first row is this boiler; the rest is sample data. */
export default function Cluster({ boiler }: { boiler: Boiler }) {
  const [samples, setSamples] = useState<any[]>([]);
  useEffect(() => {
    getJson('/api/eodb/national-registry').then((d) => setSamples(d.boilers.slice(1)), () => setSamples([]));
  }, []);
  const { latest, summary } = boiler;
  const flue = latest?.channels.TT_102?.value;
  const mine = {
    registration_id: summary.boiler_id, cluster_name: 'Sample cluster A', state: 'Tamil Nadu', state_code: 'TN',
    owner_msme: 'Sample plant A', current_pressure_bar: latest?.channels.PT_101?.value ?? null,
    mawp_bar: summary.audit.rated_bar, stack_temp_c: flue ?? null,
    crypto: summary.audit.altered.length ? 'TAMPER BREACH' : 'VERIFIED',
    status: summary.status === 'NO_EXCEPTIONS_RECORDED' ? 'NO EXCEPTIONS' : summary.status === 'SERVICE_EVENTS_TO_REVIEW' ? 'SERVICE REVIEW' : summary.status === 'REVIEWED_NOTHING_OPEN' ? 'REVIEWED' : 'INSPECTOR HOLD',
  };
  const rows = [mine, ...samples.map((s) => ({ ...s, crypto: s.crypto_chain_status, status: s.eodb_inspection_status.replace('_', ' ') }))];
  return (
    <section className="card no-print">
      <div className="card-head">
        <h3>Multi-state cluster register · sample data except the first row</h3>
        <span className="muted small">Records support inspections. They do not replace them.</span>
      </div>
      <div className="scroll">
        <table>
          <thead><tr><th>Registration ID</th><th>Cluster / state</th><th>Owner</th><th>Pressure / MAWP</th><th>Stack temp</th><th>Crypto chain</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.registration_id}>
                <td className="mono">{r.registration_id} <span className="tagline">{i ? 'SAMPLE' : 'SIMULATED'}</span></td>
                <td>{r.cluster_name}<br /><small className="muted">{r.state} ({r.state_code})</small></td>
                <td>{r.owner_msme}</td>
                <td className={r.current_pressure_bar > r.mawp_bar ? 'bad' : ''}>{r.current_pressure_bar?.toFixed(2) ?? '—'} / {r.mawp_bar.toFixed(1)} bar</td>
                <td>{r.stack_temp_c == null ? '—' : `${r.stack_temp_c.toFixed(1)} °C`}</td>
                <td className={r.crypto === 'VERIFIED' ? 'good' : 'bad'}>{r.crypto}</td>
                <td className={r.status === 'NO EXCEPTIONS' || r.status === 'REVIEWED' ? 'good' : 'bad'}>{r.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
