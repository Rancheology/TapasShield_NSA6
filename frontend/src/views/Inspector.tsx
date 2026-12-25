import { useState } from 'react';
import type { Boiler, Source } from '../data';
import Cluster from '../components/Cluster';
import Loops from '../components/Loops';
import Modal from '../components/Modal';
import { VisitLog } from '../components/Visits';
import Reviews from '../components/Reviews';
import { alarmLabel, alarmTitle, fittedText, isOpen, OUTCOMES, tag, targetTitle, when } from '../words';

const VERDICT: Record<string, [string, string]> = {
  NO_EXCEPTIONS_RECORDED: ['ok', 'No exceptions recorded'],
  NEEDS_INSPECTION: ['stop', 'Needs inspection'],
  SERVICE_EVENTS_TO_REVIEW: ['check', 'Service events to review'],
  REVIEWED_NOTHING_OPEN: ['ok', 'Reviewed, nothing open'],
  NO_DATA_ARRIVING: ['check', 'No data arriving'],
  NO_DATA: ['off', 'No records'],
};

const openSilence = (s: { visit: number | null; review: string | null }) => s.review === 'follow_up' || (!s.visit && !s.review);

export default function Inspector({ boiler, source, onTamper }:
  { boiler: Boiler; source: Source; onTamper: () => void }) {
  const simulated = source === 'sim';
  const { latest, records, summary } = boiler;
  const [open, setOpen] = useState<'summary' | 'key' | null>(null);
  const [auditAt, setAuditAt] = useState('');
  const [auditing, setAuditing] = useState(false);
  const audit = summary.audit;
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [level, verdict] = VERDICT[summary.status] ?? ['check', summary.status.replace(/_/g, ' ')];
  const shown = problemsOnly ? records.filter((r) => r.altered || !r.chain_ok || r.alarms.length) : records;

  const checks: [boolean, string, string][] = [
    [!audit.altered.length, 'Every record matches its signature',
      `Changed after signing: ${audit.altered.map((a) => `#${a.seq}`).join(', ')}`],
    [!audit.gaps.length, 'Record numbers run without a gap',
      `${audit.gaps.length} gap(s), after ${audit.gaps.map((g) => `#${g.after_seq}`).join(', ')}`],
    [!audit.newest_removed, 'No newest records deleted', `${audit.newest_removed} newest record(s) removed`],
    [!audit.silences.some(openSilence), 'No unexplained silent periods',
      audit.silences.filter(openSilence).map((s) => `${when(s.from_ts)} to ${when(s.to_ts)}`).join('; ')],
    [audit.visit_log.ok, 'Service visit entries unchanged',
      `Service visit entries changed or removed: ${[...audit.visit_log.altered, ...audit.visit_log.missing].join(', ')}`],
    [audit.review_log.ok, 'Review entries unchanged',
      `Review entries changed or removed: ${[...audit.review_log.altered, ...audit.review_log.missing].join(', ')}`],
    [!summary.heavy_visit_use, 'Service visit time is 24 h or less in any 7 days',
      `Heavy service visit use: ${summary.busiest_week_hours} h within 7 days`],
    [!audit.rating_changes.length, `Rated pressure unchanged at ${audit.rated_bar} bar`,
      audit.rating_changes.map((c) => `Changed ${c.old_bar} → ${c.new_bar} bar on ${when(Math.floor(c.at))}; up to #${c.after_seq} judged at ${c.old_bar} bar`).join('; ')],
  ];

  const bad = audit.altered.length > 0 || !audit.intact;
  // The summary is rebuilt from every stored byte on each request, so this is a full re-check.
  const runAudit = () => {
    setAuditing(true);
    window.setTimeout(() => { setAuditing(false); setAuditAt(new Date().toLocaleTimeString()); }, 700);
  };

  return (
    <div className="stack">
      <section className="register">
        <div>
          <h2>Boiler Inspection Register <span className="tagline">{simulated ? 'DEMONSTRATION' : 'PROPOSAL'}</span></h2>
          <p className="muted small">{simulated ? 'Simulated data' : 'Device records'} · Monitored boiler ID <b>{summary.boiler_id}</b></p>
        </div>
        <div className="actions no-print">
          <button type="button" className="btn" onClick={() => setOpen('summary')}>View monitoring summary</button>
          <button type="button" className="btn" onClick={() => setOpen('key')}>Inspect public key</button>
          {simulated && <button type="button" className="btn danger" onClick={() => { setAuditAt(''); onTamper(); }}>Simulate DB tamper attack</button>}
          <button type="button" className="btn primary" disabled={auditing} onClick={runAudit}>{auditing ? 'Auditing ledger…' : 'Run forensic audit'}</button>
        </div>
      </section>

      {auditAt && (
        <section className={bad ? 'audit audit-bad' : 'audit'} role="status">
          <div className="card-head">
            <b>{audit.altered.length ? `TAMPER DETECTED: record ${audit.altered.map((a) => `#${a.seq}`).join(', ')} was modified`
              : bad ? 'CHAIN PROBLEM: records are missing' : 'Audit passed: every signature and hash link verified'}</b>
            <small>{audit.records} records · checked {auditAt}</small>
          </div>
          {records.filter((r) => r.altered).map((r) => (
            <dl className="keep mono" key={r.seq}>
              <dt>Record</dt><dd>#{r.seq}</dd>
              <dt>Forensic reason</dt><dd>Stored bytes no longer match the box&apos;s hash and signature</dd>
              <dt>Signed hash</dt><dd>{r.hash}</dd>
              <dt>Recomputed</dt><dd>{r.raw_hash}</dd>
            </dl>
          ))}
        </section>
      )}

      <div className="facts">
        <div><small>Registered MAWP</small><b>{audit.rated_bar.toFixed(2)} bar</b></div>
        <div><small>Signing key</small><b>{simulated ? 'Software P-256' : 'ECDSA P-256'}</b><small>{simulated ? 'Demo key' : 'Held in ESP32 flash'}</small></div>
        <div><small>Hash chain integrity</small><b className={bad ? 'bad' : 'good'}>{bad ? 'BROKEN / CORRUPTED' : '100% UNBROKEN'}</b><small>Genesis 00000000…</small></div>
        <div><small>Summary status</small><b className={{ ok: 'good', check: 'warn' }[level] ?? 'bad'}>{verdict.toUpperCase()}</b><small>Over the whole record</small></div>
      </div>

      {audit.altered.length > 0 && (
        <div className="banner" role="alert">
          <strong>RECORD ALTERED AFTER SIGNING</strong>
          <span>
            Record {audit.altered.map((a) => `#${a.seq}`).join(', ')} no longer matches the box&apos;s signature. The counts
            below leave it out.
          </span>
        </div>
      )}

      <div className="split even">
        <section className={`card verdict verdict-${level}`}>
          <h3>Result over the whole record</h3>
          <p className="stamp">{verdict}</p>
          <p>{audit.records} stored records · {fittedText(audit.not_fitted)}</p>
          {summary.silent_since && <p className="bad" role="alert">Nothing received since {when(Math.floor(summary.silent_since))}.</p>}
          {simulated && <p className="bad">SIMULATED DATA. Not evidence about any real boiler.</p>}
          <button type="button" className="btn primary no-print" onClick={() => window.print()}>Print inspection report</button>
          <p className="muted small">{summary.note}</p>
        </section>

        <section className="card">
          <h3>Can the record be trusted?</h3>
          <ul className="checks">
            {checks.map(([pass, good, bad]) => (
              <li key={good} className={pass ? 'pass' : 'fail'}>
                <span aria-label={pass ? 'passed' : 'failed'}>{pass ? '✓' : '✕'}</span>{pass ? good : bad}
              </li>
            ))}
          </ul>
          <h3>Write these in your own notebook</h3>
          <dl className="keep">
            <dt>Boiler</dt><dd>{summary.boiler_id}</dd>
            <dt>Last record</dt><dd>#{audit.tip.seq}</dd>
            <dt>Its hash</dt><dd title={audit.tip.hash}>{audit.tip.hash.slice(0, 16)}</dd>
            <dt>Box key</dt><dd>{audit.key_fingerprint}</dd>
            <dt>Rated</dt><dd>{audit.rated_bar} bar</dd>
            <dt>Visit log</dt><dd title={audit.visit_log.tip_hash}>{summary.visits.length} · {audit.visit_log.tip_hash.slice(0, 16)}</dd>
            <dt>Review log</dt><dd title={audit.review_log.tip_hash}>{summary.reviews.length} · {audit.review_log.tip_hash.slice(0, 16)}</dd>
          </dl>
          <p className="muted small">Compare them at your next visit. Whoever runs the server could rewrite its database, even add a past service visit, so check each visit with the person named.</p>
        </section>
      </div>

      <Reviews boiler={boiler} source={source} />

      <VisitLog visits={summary.visits} />

      <section className="card">
        <h3>Exceptions</h3>
        {summary.exceptions.length ? (
          <div className="scroll">
            <table>
              <thead><tr><th>What</th><th>Records</th><th>From</th><th>To</th></tr></thead>
              <tbody>
                {summary.exceptions.map((e) => (
                  <tr key={`${e.code}-${e.channel}-${e.service}`}>
                    <td className={e.safety ? 'bad' : 'warn'}>{alarmTitle(e)}</td>
                    <td>{e.records} (#{e.first_seq}–#{e.last_seq})</td>
                    <td>{when(e.first_ts)}</td>
                    <td>{when(e.last_ts)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">{summary.service_events.length || summary.reviewed.length ? 'No open alarm outside a service visit.' : 'No alarm in any record that passes its signature check.'}</p>}
      </section>

      <section className="card log">
        <div className="card-head">
          <h3>Signed log, latest {records.length} of {audit.records}</h3>
          <label className="no-print"><input type="checkbox" checked={problemsOnly} onChange={(e) => setProblemsOnly(e.target.checked)} /> Only problems</label>
        </div>
        <div className="scroll tall">
          <table>
            <thead><tr><th>Record</th><th>Measured</th><th>PT-101</th><th>TT-101</th><th>LT-101</th><th>Finding</th><th>Hash</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.seq} className={r.altered ? 'tr-bad' : ''}>
                  <td>#{r.seq}{!r.chain_ok && ' (gap)'}</td>
                  <td>{r.altered ? 'not trusted' : when(r.ts)}</td>
                  {['PT_101', 'TT_101', 'LT_101'].map((k) => (
                    <td key={k} aria-label={tag(k)}>{r.channels[k]?.value ?? '—'}</td>
                  ))}
                  <td className={r.alarms.some(isOpen) ? 'bad' : r.alarms.length ? 'warn' : 'muted'}>{r.alarms.map(alarmLabel).join(', ') || 'none'}</td>
                  <td className="mono" title={r.hash}>{r.hash.slice(0, 8)}</td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={7} className="muted">No problem records in this window.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Signed hash-chained ledger</h3>
          <span className="muted small">Each block holds a SHA-256 link to the one before and a NIST P-256 signature</span>
        </div>
        <div className="scroll tall ledger">
          {records.slice(0, 50).map((r) => (
            <article key={r.seq} className={r.altered || !r.chain_ok ? 'block block-bad' : 'block'}>
              <header>
                <b>BLOCK #{r.seq}</b><small>{r.altered ? 'time not trusted' : when(r.ts)}</small>
                <em className={r.altered ? 'bad' : 'good'}>{r.altered ? '✕ SIGNATURE INVALID' : '✓ ECDSA P-256 VALID'}</em>
                <em className={r.chain_ok && !r.altered ? 'link' : 'bad'}>{r.chain_ok && !r.altered ? 'CHAIN LINKED' : 'CHAIN BROKEN'}</em>
              </header>
              {!r.altered && (
                <p>Pressure <b>{r.channels.PT_101?.value ?? '—'} bar</b> · Steam <b>{r.channels.TT_101?.value ?? '—'} °C</b> ·
                  Flue <b>{r.channels.TT_102?.value ?? '—'} °C</b> · Water <b>{r.channels.LT_101?.value ?? '—'} %</b></p>
              )}
              <dl className="keep mono">
                <dt>PREV_HASH</dt><dd>{r.prev_hash ?? 'not trusted'}</dd>
                <dt>CURR_HASH</dt><dd>{r.hash}</dd>
                <dt>SIGNATURE</dt><dd title={r.signature}>{r.signature.slice(0, 40)}…{r.signature.slice(-12)}</dd>
              </dl>
            </article>
          ))}
        </div>
      </section>

      {latest && <Loops latest={latest} />}
      {simulated && <Cluster boiler={boiler} />}

      {open === 'key' && (
        <Modal title={simulated ? 'Demo ECDSA P-256 public key (PEM)' : 'Registered ECDSA P-256 public key (PEM)'} onClose={() => setOpen(null)}>
          <p className="muted small">{simulated ? 'The simulator makes this key when it starts or is reset.' : 'The box makes its own key and is registered once.'} Fingerprint {audit.key_fingerprint}.</p>
          <pre className="mono">{audit.public_key_pem}</pre>
        </Modal>
      )}
      {open === 'summary' && (
        <Modal title="TapasShield monitoring summary" onClose={() => setOpen(null)}>
          <p className="tagline">{simulated ? 'DEMONSTRATION · NOT ISSUED BY ANY AUTHORITY' : 'NOT ISSUED BY ANY AUTHORITY'}</p>
          <h2>Record of exceptions</h2>
          <p className="muted small">Not a certificate of use. Only the boiler authority can issue one.</p>
          <p className={`stamp verdict-${level}`}>{verdict}</p>
          <dl className="keep">
            <dt>Summary no.</dt><dd>{simulated ? 'DEMO-' : ''}SUMMARY-{String(audit.tip.seq).padStart(5, '0')}</dd>
            <dt>Boiler</dt><dd>{summary.boiler_id}</dd>
            {simulated && <><dt>Owner</dt><dd>Sample plant A (sample)</dd><dt>Boiler type</dt><dd>Fire-tube steam boiler (sample)</dd></>}
            <dt>MAWP</dt><dd>{audit.rated_bar} bar</dd>
            <dt>Stored records</dt><dd>{audit.records}</dd>
            <dt>Chain tip hash</dt><dd>{audit.tip.hash}</dd>
            <dt>Key fingerprint</dt><dd>{audit.key_fingerprint}</dd>
            <dt>Latest signature</dt><dd>{records[0]?.signature}</dd>
          </dl>
          <h3>What was found</h3>
          <ul>
            {audit.altered.map((a) => <li key={a.seq} className="bad">Stored record #{a.seq} was altered after signing</li>)}
            {summary.exceptions.map((e) => <li key={`${e.code}-${e.channel}-${e.service}`} className="bad">{alarmTitle(e)} ({e.records} records)</li>)}
            {summary.service_events.map((e) => <li key={`s-${e.code}-${e.channel}`} className="warn">{alarmTitle(e)} during a service visit ({e.records} records)</li>)}
            {summary.reviewed.map((e) => <li key={`r-${e.code}-${e.channel}-${e.service}-${e.review}`}>{alarmTitle(e)} ({e.records} records), closed by review {e.review}</li>)}
            {audit.silences.some((s) => s.visit) && <li className="warn">Box sent nothing for part of a service visit</li>}
            {audit.silences.some((s) => !s.visit) && <li className="warn">Box sent nothing for a period outside any service visit</li>}
            {!audit.review_log.ok && <li className="bad">The review log was changed</li>}
            {summary.heavy_visit_use && <li className="bad">Heavy service visit use: {summary.busiest_week_hours} h within 7 days</li>}
            {!audit.visit_log.ok && <li className="bad">The service visit log was changed</li>}
            {summary.status === 'NO_EXCEPTIONS_RECORDED' && <li className="good">No exceptions recorded</li>}
          </ul>
          <h3>Inspector decisions</h3>
          <ul>
            {summary.reviews.map((r) => <li key={r.n}>{r.altered ? `Review ${r.n}: entry changed` : `Review ${r.n}: ${OUTCOMES[r.outcome!]}, ${targetTitle(r.target!, r.channel, r.service)}. ${r.note} (${r.name}, name as typed, ${when(r.at!)})`}</li>)}
            {!summary.reviews.length && <li>None</li>}
          </ul>
          <h3>Service visits</h3>
          <ul>
            {summary.visits.map((v) => <li key={v.n}>{v.altered ? `Visit ${v.n}: entry changed` : `Visit ${v.n}: ${v.name} (name as typed), ${when(v.start)} to ${when(v.end)}${v.late ? ', logged late' : ''}`}</li>)}
            {!summary.visits.length && <li>None logged</li>}
          </ul>
        </Modal>
      )}
    </div>
  );
}
