import { useState } from 'react';
import type { Boiler } from '../data';
import { alarmTitle, fittedText, tag, when } from '../words';

const VERDICT: Record<string, [string, string]> = {
  NO_EXCEPTIONS_RECORDED: ['ok', 'No exceptions recorded'],
  NEEDS_INSPECTION: ['stop', 'Needs inspection'],
  NO_DATA_ARRIVING: ['check', 'No data arriving'],
  NO_DATA: ['off', 'No records'],
};

export default function Inspector({ boiler, simulated }: { boiler: Boiler; simulated: boolean }) {
  const { records, summary } = boiler;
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
    [!audit.silences.length, 'No unexplained silent periods',
      audit.silences.map((s) => `${when(s.from_ts)} to ${when(s.to_ts)}`).join('; ')],
    [!audit.rating_changes.length, `Rated pressure unchanged at ${audit.rated_bar} bar`,
      audit.rating_changes.map((c) => `Changed ${c.old_bar} → ${c.new_bar} bar on ${when(Math.floor(c.at))}; up to #${c.after_seq} judged at ${c.old_bar} bar`).join('; ')],
  ];

  return (
    <div className="stack">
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
          </dl>
          <p className="muted small">Compare them at your next visit. Whoever runs the server could rewrite its database.</p>
        </section>
      </div>

      <section className="card">
        <h3>Exceptions</h3>
        {summary.exceptions.length ? (
          <div className="scroll">
            <table>
              <thead><tr><th>What</th><th>Records</th><th>From</th><th>To</th></tr></thead>
              <tbody>
                {summary.exceptions.map((e) => (
                  <tr key={e.code}>
                    <td className={e.safety ? 'bad' : 'warn'}>{alarmTitle(e)}</td>
                    <td>{e.records} (#{e.first_seq}–#{e.last_seq})</td>
                    <td>{when(e.first_ts)}</td>
                    <td>{when(e.last_ts)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">No alarm in any record that passes its signature check.</p>}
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
                  <td className={r.alarms.length ? 'bad' : 'muted'}>{r.alarms.map(alarmTitle).join(', ') || 'none'}</td>
                  <td className="mono" title={r.hash}>{r.hash.slice(0, 8)}</td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={7} className="muted">No problem records in this window.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
