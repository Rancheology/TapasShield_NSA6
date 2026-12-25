import { useEffect, useState } from 'react';
import { getJson, useBoiler, type Source } from './data';
import { ThemeToggle, store, stored } from './theme';
import Inspector from './views/Inspector';
import Owner from './views/Owner';

type View = 'owner' | 'inspector';
const SCENARIOS = [
  ['normal', 'Normal (12 bar)'],
  ['overpressure', 'MAWP overpressure'],
  ['wirecut', 'Sensor wire cut'],
  ['fake', 'Sensor spoof'],
  ['coldwork', 'Cold shutdown work'],
];

// Older links: #live meant the real device, #simulator the demo.
const hash = window.location.hash;

export default function App() {
  const [view, setView] = useState<View>(hash.includes('inspector') ? 'inspector' : 'owner');
  const [source, setSource] = useState<Source | null>(
    hash.includes('live') ? 'device' : hash.includes('simulator') ? 'sim' : (stored('source') as Source | null));

  // First visit: show the real box if one is registered, otherwise the demo.
  useEffect(() => {
    if (!source) getJson('/api/device').then((d) => setSource(d.devices.length ? 'device' : 'sim'), () => setSource('sim'));
  }, [source]);
  useEffect(() => {
    const onHash = () => setView(window.location.hash.includes('inspector') ? 'inspector' : 'owner');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return source ? <Site view={view} setView={setView} source={source} setSource={(s) => { store('source', s); setSource(s); }} /> : null;
}

function Site({ view, setView, source, setSource }:
  { view: View; setView: (v: View) => void; source: Source; setSource: (s: Source) => void }) {
  const [chosen, setChosen] = useState('');
  const [bump, setBump] = useState(0);
  const [said, setSaid] = useState('');
  const { ids, boiler, mode, error, loading } = useBoiler(source, chosen, bump);
  const simulated = source === 'sim';

  const post = async (path: string) => {
    try {
      const res = await fetch(`/api/sim/${path}`, { method: 'POST' });
      if (!res.ok) throw new Error();
      const body = await res.json();
      setSaid(body.edited_seq ? `Record #${body.edited_seq} was rewritten to 12.0 bar without the signing key.` : '');
    } catch {
      setSaid('The server did not accept that.');
    }
    setBump((n) => n + 1);
  };

  return (
    <>
      <div className="simbar no-print">
        <div className="wrap">
          <div className="seg" role="group" aria-label="Data source">
            <button type="button" aria-pressed={simulated} onClick={() => setSource('sim')}>Simulator</button>
            <button type="button" aria-pressed={!simulated} onClick={() => { setSaid(''); setSource('device'); }}>Real device</button>
          </div>
          {simulated ? (
            <>
              <span className="live">{error ? 'RECONNECTING' : 'LIVE'} · SEQ #{boiler?.latest?.seq ?? '—'}</span>
              <div className="scenarios" role="group" aria-label="Simulator controls">
                {SCENARIOS.map(([id, name]) => (
                  <button type="button" key={id} className="btn" aria-pressed={mode === id} onClick={() => post(`scenario/${id}`)}>{name}</button>
                ))}
                <button type="button" className="btn danger" onClick={() => post('scenario/edit-log')}>Simulate DB tamper</button>
              </div>
              <button type="button" className="btn" onClick={() => post('reset')}>Reset system</button>
              {said && <p className="said" role="status">{said}</p>}
            </>
          ) : <p>Showing readings from registered boxes. Simulator buttons do not touch them.</p>}
        </div>
      </div>

      <header className="top">
        <div className="wrap">
          <div className="brand">
            <span className="mark" aria-hidden="true">T</span>
            <div><h1>TapasShield <span className="badge">NSA 6.0 entry</span></h1><small>Signed boiler records to support inspection · Prototype, not a certified safety or government system</small></div>
          </div>
          <nav className="views no-print" aria-label="Views">
            {(['owner', 'inspector'] as View[]).map((v) => (
              <a key={v} href={`#${v}`} aria-current={view === v ? 'page' : undefined} onClick={() => setView(v)}>
                {v === 'owner' ? 'Owner View' : 'Inspector View'}
              </a>
            ))}
          </nav>
          <div className="no-print"><ThemeToggle /></div>
        </div>
      </header>

      <main className="wrap">
        <div className="nameplate">
          <label>
            <small>Boiler</small>
            {ids.length > 1 ? (
              <select value={boiler?.id ?? chosen} onChange={(e) => setChosen(e.target.value)}>
                {ids.map((d) => <option key={d}>{d}</option>)}
              </select>
            ) : <b>{ids[0] ?? '—'}</b>}
          </label>
          {boiler && <div><small>Rated pressure</small><b>{boiler.summary.audit.rated_bar} bar</b></div>}
          {boiler?.latest && <div><small>Last record</small><b>#{boiler.latest.seq}</b></div>}
          {boiler?.latest && <div><small>Box</small><b className={boiler.latest.online ? 'good' : 'bad'}>{boiler.latest.online ? 'Online' : 'OFFLINE'}</b></div>}
          {simulated && <span className="chip">SIMULATED DATA</span>}
          {!simulated && boiler?.latest?.source === 'test_sender' && <span className="chip">TEST SENDER, NOT A REAL BOX</span>}
        </div>

        {error && <p role="alert" className="note warn">{error}</p>}
        {!simulated && !loading && !ids.length && <p className="card">No device is registered yet. See README, “Connect a device”.</p>}
        {boiler && (view === 'owner'
          ? <Owner boiler={boiler} source={source} />
          : <Inspector key={`${source}-${boiler.id}`} boiler={boiler} simulated={simulated} onTamper={() => post('scenario/edit-log')} />)}
      </main>

      <footer className="wrap">
        <span className="mono">PROTOTYPE · CURVE NIST P-256 (secp256r1) · AFE ADS1115 16-bit · 150 Ω shunt</span>
        <span>It records and reports; it does not control the boiler and does not replace relief valves, interlocks or inspection.</span>
        <a className="no-print" href="/hardware.html" target="_blank" rel="noreferrer">Hardware design (separate page)</a>
      </footer>
    </>
  );
}
