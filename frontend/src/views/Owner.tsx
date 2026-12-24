import type { Boiler } from '../data';
import Gauge from '../components/Gauge';
import Mimic from '../components/Mimic';
import Trend from '../components/Trend';
import { STATE_TEXT, SHORT, alarmAction, alarmTitle, tag, when } from '../words';

export default function Owner({ boiler }: { boiler: Boiler }) {
  const { latest, records, summary } = boiler;
  const rated = summary.audit.rated_bar;
  if (!latest) return <p className="card">Registered, but no readings have arrived from this boiler yet.</p>;

  const offline = !latest.online;
  const stop = latest.alarms.some((a) => a.safety);
  const level = latest.altered ? 'stop' : offline ? 'off' : stop ? 'stop' : latest.alarms.length ? 'check' : 'ok';
  const headline = latest.altered ? 'The latest stored record was changed'
    : offline ? 'No data is arriving from the boiler'
    : latest.alarms.length ? alarmTitle(latest.alarms.find((a) => a.safety) ?? latest.alarms[0])
    : 'Boiler readings are normal';
  const action = latest.altered ? 'Its values are hidden. Tell your inspector.'
    : offline ? `Last record ${when(latest.ts)}. Check the box, its power and its network. Watch the gauge directly.`
    : latest.alarms.length ? alarmAction((latest.alarms.find((a) => a.safety) ?? latest.alarms[0]).code)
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
          {!offline && latest.alarms.length > 1 && <p>Also: {latest.alarms.slice().sort((a, b) => +b.safety - +a.safety).slice(1).map(alarmTitle).join(' · ')}</p>}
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

      <section className="card">
        <h3>Pressure trend, last {records.length} records</h3>
        <Trend records={records} rated={rated} />
      </section>

      <div className="split">
        <section className="card">
          <h3>Sensors</h3>
          <ul className="rows">
            {Object.entries(latest.channels).map(([key, c]) => (
              <li key={key} className={latest.alarms.some((a) => a.channel === key) ? 'row-bad' : ''}>
                <span className="dot" data-state={latest.alarms.some((a) => a.channel === key) ? 'alarm' : c.state} />
                <span>{SHORT[key]} <small>{tag(key)}</small></span>
                <b>{c.value === null ? 'Unavailable' : `${c.value} ${c.unit}`}</b>
                <small>{c.state === 'ok' ? `${c.ma!.toFixed(2)} mA` : STATE_TEXT[c.state]}</small>
              </li>
            ))}
            {latest.altered && <li>Values hidden because the record was changed.</li>}
          </ul>
        </section>
        <section className="card">
          <h3>What has happened</h3>
          {!summary.exceptions.length && !summary.audit.altered.length && <p className="muted">No problems recorded so far.</p>}
          <ul className="events">
            {summary.audit.altered.map((a) => <li key={a.seq} className="bad">Record #{a.seq} was changed after signing</li>)}
            {summary.exceptions.slice().sort((a, b) => b.last_seq - a.last_seq).map((e) => (
              <li key={e.code} className={e.safety ? 'bad' : 'warn'}>
                <b>{alarmTitle(e)}</b>
                <small>{e.records} record(s) · last {when(e.last_ts)}</small>
              </li>
            ))}
          </ul>
          <p className="muted small">Your inspector sees this same history. For a real boiler, this website has no way to clear it.</p>
        </section>
      </div>
    </div>
  );
}
