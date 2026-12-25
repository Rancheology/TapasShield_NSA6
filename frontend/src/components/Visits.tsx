import { useState, type FormEvent } from 'react';
import { apiBase, type Boiler, type Source, type Visit } from '../data';
import { alarmTitle, REASONS, when } from '../words';

const span = (v: Visit) => `${when(v.start)} to ${when(v.end)}`;
const hours = (v: Visit) => `${+((v.end - v.start) / 3600).toFixed(1)} h`;
const STATE = { upcoming: 'Not started', open: 'Open now', ended: 'Ended' };

/** Owner side: log planned work before it starts. */
export function VisitForm({ boiler, source }: { boiler: Boiler; source: Source }) {
  const [said, setSaid] = useState('');
  const open = boiler.summary.visits.find((v) => v.state === 'open');
  const next = boiler.summary.visits.find((v) => v.state === 'upcoming');

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = Object.fromEntries(new FormData(form)) as Record<string, string>;
    setSaid('Saving…');
    try {
      const res = await fetch(`${apiBase(source)}/${encodeURIComponent(boiler.id)}/visits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: f.name, reason: f.reason, details: f.details, hours: Number(f.hours),
          start: f.start ? Math.floor(new Date(f.start).getTime() / 1000) : null }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'check the entries');
      form.reset();
      setSaid(`Visit ${body.n} logged.`);
    } catch (err) {
      setSaid(`Not logged: ${err instanceof Error ? err.message : 'the server did not answer'}.`);
    }
  };

  return (
    <section className="card no-print">
      <h3>Service visit</h3>
      {open && <p className="note warn">Visit open: <b>{REASONS[open.reason!]}</b>, {open.name}, until {when(open.end)}.</p>}
      {!open && next && <p className="note">Visit planned: {REASONS[next.reason!]}, {next.name}, {span(next)}.</p>}
      <p className="muted small">Log planned work <b>before</b> it starts, so your inspector can tell it apart from tampering.
        Alarms are still recorded. In a hot boiler, low water, high pressure and a lost pressure, water level or steam
        temperature signal always count.</p>
      <form className="visit-form" onSubmit={submit}>
        <label>Person responsible<input name="name" required minLength={2} maxLength={80} autoComplete="name" /></label>
        <label>Reason
          <select name="reason">{Object.entries(REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label>Work planned<input name="details" maxLength={200} placeholder="Optional" /></label>
        <label>Starts<input name="start" type="datetime-local" /><small>Blank means now</small></label>
        <label>Hours<input name="hours" type="number" defaultValue={4} min={0.5} max={24} step={0.5} required /></label>
        <button type="submit" className="btn primary">Log visit</button>
      </form>
      {said && <p role="status">{said}</p>}
      <p className="muted small">There are no user accounts yet, so the name is recorded as typed, not proven.</p>
    </section>
  );
}

/** Inspector side: every visit and what happened in it. */
export function VisitLog({ visits }: { visits: Visit[] }) {
  return (
    <section className="card">
      <h3>Service visits</h3>
      {!visits.length && <p className="muted">No service visit has been logged.</p>}
      <ul className="events">
        {visits.map((v) => v.altered ? (
          <li key={v.n} className="bad"><b>Visit {v.n}: entry changed after it was saved. It excuses nothing.</b></li>
        ) : (
          <li key={v.n} className={v.late || v.events!.some((e) => e.counted && !e.closed) ? 'bad' : 'warn'}>
            <b>Visit {v.n}: {REASONS[v.reason!]} · {v.name} (name as typed)</b>
            {v.details && <small>{v.details}</small>}
            <small>{span(v)} ({hours(v)}) · {STATE[v.state!]}</small>
            <small>Logged {when(v.logged_at!)}{v.late && <b className="bad"> · LOGGED LATE: covers nothing before this time</b>}</small>
            {v.events!.map((e) => (
              <small key={`${e.code}-${e.counted}-${e.closed}`} className={e.counted && !e.closed ? 'bad' : ''}>
                {alarmTitle(e)}: {e.records} record(s), {e.closed ? 'closed by an inspector review' : e.counted ? 'still counts against the boiler' : 'during service'}
              </small>
            ))}
            {v.silences! > 0 && <small>Box sent nothing for {v.silences} period(s) during service</small>}
            {!v.events!.length && !v.silences && <small>Nothing to report in this window</small>}
          </li>
        ))}
      </ul>
      <p className="muted small">A visit hides nothing: every record stays in the log below. A faked sensor reading can still fool these rules.</p>
    </section>
  );
}
