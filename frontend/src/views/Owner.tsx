import type { Boiler, Source } from '../data';
import Gauge from '../components/Gauge';
import Mimic from '../components/Mimic';
import Trend from '../components/Trend';
import Loops from '../components/Loops';
import Performance from '../components/Performance';
import { VisitForm } from '../components/Visits';
import { alarmAction, alarmLabel, alarmTitle, isOpen, OUTCOMES, targetTitle, when } from '../words';

export default function Owner({ boiler, source }: { boiler: Boiler; source: Source }) {
  const { latest, records, summary } = boiler;
  const rated = summary.audit.rated_bar;
  if (!latest) return <p className="card">Registered, but no readings have arrived from this boiler yet.</p>;

  const offline = !latest.online;
  // Open alarms come first, safety ones before the rest; those explained by a visit or a review come last.
  const alarms = latest.alarms.slice().sort((a, b) => +isOpen(b) - +isOpen(a) || +b.safety - +a.safety);
  const top = alarms[0];
  const stop = alarms.some((a) => a.safety && isOpen(a));
  const level = latest.altered ? 'stop' : offline ? 'off' : stop ? 'stop' : latest.alarms.length ? 'check' : 'ok';
  const headline = latest.altered ? 'The latest stored record was changed'
    : offline ? 'No data is arriving from the boiler'
    : top ? alarmLabel(top)
    : 'Boiler readings are normal';
  const action = latest.altered ? 'Its values are hidden. Tell your inspector.'
    : offline ? `Last record ${when(latest.ts)}. Check the box, its power and its network. Watch the gauge directly.`
    : top ? (isOpen(top) ? alarmAction(top.code) : `${top.review ? 'Your inspector has reviewed this.' : 'Logged service work is in progress.'} Check the gauge before you rely on the boiler.`)
    : 'Nothing needs your attention right now.';

  return (
    <div className="stack">
      {summary.audit.altered.length > 0 && (
        <div className="banner" role="alert">
          <strong>RECORD ALTERED AFTER SIGNING</strong>
          <span>
            Record {summary.audit.altered.map((a) => `#${a.seq}`).join(', ')} no longer matches the box&apos;s signature.
            Someone changed the stored data. Tell your inspector.
          </span>
        </div>
      )}
      <section className={`status status-${level}`} role="status">
        <span className="lamp" aria-hidden="true" />
        <div>
          <h2>{headline}</h2>
          <p>{action}</p>
          {!offline && alarms.length > 1 && <p>Also: {alarms.slice(1).map(alarmLabel).join(' · ')}</p>}
        </div>
      </section>
      {latest.ts > 0 && latest.received_at - latest.ts > 60 && (
        <p className="note warn" role="alert">Old reading: the box is still sending its backlog.</p>
      )}

      <div className="split">
        <section className="card">
          <h3>Your boiler now{offline && ' (last known)'}</h3>
          <Mimic channels={latest.channels} over={(latest.channels.PT_101?.value ?? 0) > rated} />
        </section>
        <section className="card center">
          <h3>Steam pressure</h3>
          <Gauge value={latest.channels.PT_101?.value ?? null} rated={rated} />
        </section>
      </div>

      <VisitForm key={`${source}-${boiler.id}`} boiler={boiler} source={source} />

      <Performance records={records} latest={latest} rated={rated} />
      <Loops latest={latest} />

        <section className="card">
          <h3>What has happened</h3>
          {!summary.exceptions.length && !summary.service_events.length && !summary.reviewed.length && !summary.audit.altered.length && <p className="muted">No problems recorded so far.</p>}
          <ul className="events">
            {summary.audit.altered.map((a) => <li key={a.seq} className="bad">Record #{a.seq} was changed after signing</li>)}
            {summary.exceptions.slice().sort((a, b) => b.last_seq - a.last_seq).map((e) => (
              <li key={`${e.code}-${e.channel}-${e.service}`} className={e.safety ? 'bad' : 'warn'}>
                <b>{alarmTitle(e)}</b>
                <small>{e.records} record(s) · last {when(e.last_ts)}</small>
              </li>
            ))}
            {summary.service_events.map((e) => (
              <li key={`s-${e.code}-${e.channel}`} className="warn">
                <b>{alarmTitle(e)} (during service)</b>
                <small>{e.records} record(s) · last {when(e.last_ts)}</small>
              </li>
            ))}
            {summary.reviews.filter((r) => !r.altered).map((r) => (
              <li key={`r-${r.n}`} className={r.outcome === 'follow_up' ? 'bad' : 'good'}>
                <b>Inspector: {OUTCOMES[r.outcome!].toLowerCase()} · {targetTitle(r.target!, r.channel, r.service)}</b>
                <small>{r.note} · {when(r.at!)}</small>
              </li>
            ))}
          </ul>
          <p className="muted small">Your inspector sees this same history. For a real boiler, this website has no way to clear it.</p>
        </section>
    </div>
  );
}
