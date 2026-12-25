import { useState, type FormEvent } from 'react';
import { apiBase, type Boiler, type Source } from '../data';
import { alarmTitle, OUTCOMES, tag, targetTitle, when } from '../words';
import Modal from './Modal';

type Item = { target: string; channel?: string | null; service?: boolean; upto: number; title: string; detail: string; bad: boolean };

/** Everything an inspector can still decide on. Edited or missing records are never in this list. */
function openItems({ summary }: Boiler): Item[] {
  const items: Item[] = [...summary.exceptions, ...summary.service_events]
    .filter((e) => e.code !== 'RECORD_ALTERED')
    .map((e) => ({
      target: e.code, channel: e.channel, service: e.service, upto: e.last_seq, title: alarmTitle(e),
      bad: summary.exceptions.includes(e),
      detail: `${e.channel ? `${tag(e.channel)} · ` : ''}${e.records} record(s), #${e.first_seq} to #${e.last_seq}, last ${when(e.last_ts)}` +
        (e.service ? ' · during a service visit' : '') + (e.follow_up ? ' · follow-up asked for' : ''),
    }));
  const quiet = summary.audit.silences.filter((s) => !s.review || s.review === 'follow_up');
  if (quiet.length) {
    items.push({
      target: 'SILENCE', upto: Math.max(...quiet.map((s) => s.seq)), title: targetTitle('SILENCE'),
      bad: quiet.some((s) => !s.visit || s.review),
      detail: quiet.map((s) => `${when(s.from_ts)} to ${when(s.to_ts)}${s.visit ? ' (service visit)' : ''}`).join('; '),
    });
  }
  if (summary.heavy_visit_use && (!summary.heavy_visit_review || summary.heavy_visit_review === 'follow_up')) {
    items.push({ target: 'HEAVY_VISIT_USE', upto: summary.visits.length, title: targetTitle('HEAVY_VISIT_USE'), bad: true,
      detail: `${summary.busiest_week_hours} h of service visits within 7 days` });
  }
  return items;
}

export default function Reviews({ boiler, source }: { boiler: Boiler; source: Source }) {
  const { summary } = boiler;
  const [item, setItem] = useState<Item | null>(null);
  const [said, setSaid] = useState('');
  const real = source === 'device';
  const items = openItems(boiler);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setSaid('Saving…');
    try {
      const res = await fetch(`${apiBase(source)}/${encodeURIComponent(boiler.id)}/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...f, target: item!.target, channel: item!.channel, service: !!item!.service, upto: item!.upto }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'check the entries');
      setItem(null);
      setSaid(`Review ${body.n} saved.`);
    } catch (err) {
      setSaid(`Not saved: ${err instanceof Error ? err.message : 'the server did not answer'}.`);
    }
  };

  return (
    <section className="card">
      <h3>Inspector review</h3>
      {!items.length && <p className="muted">Nothing is waiting for a review.</p>}
      <ul className="events">
        {items.map((i) => (
          <li key={`${i.target}-${i.channel}-${i.service}`} className={i.bad ? 'bad' : 'warn'}>
            <b>{i.title}</b>
            <small>{i.detail}</small>
            <button type="button" className="btn no-print" onClick={() => { setSaid(''); setItem(i); }}>Review</button>
          </li>
        ))}
      </ul>
      {said && !item && <p role="status">{said}</p>}

      {summary.reviews.length > 0 && <h3>Decisions so far</h3>}
      <ul className="events">
        {summary.reviews.map((r) => r.altered ? (
          <li key={r.n} className="bad"><b>Review {r.n}: entry changed after it was saved. It closes nothing.</b></li>
        ) : (
          <li key={r.n} className={r.outcome === 'follow_up' ? 'bad' : 'good'}>
            <b>{OUTCOMES[r.outcome!]}: {targetTitle(r.target!, r.channel, r.service)}</b>
            <small>{r.note}</small>
            <small>{r.name} (name as typed), {when(r.at!)} · covers {r.target === 'HEAVY_VISIT_USE' ? 'visit time up to then' : `up to record ${r.upto}`}</small>
          </li>
        ))}
      </ul>
      <p className="muted small">
        A review is added beside the record and removes nothing. Edited or missing records cannot be reviewed away.
        {real ? ' Saving needs the inspector code set on the server; there are no user accounts.' : ' The demo asks for no code.'}
      </p>

      {item && (
        <Modal title={`Review: ${item.title}`} onClose={() => setItem(null)}>
          <p className="muted small">{item.detail}</p>
          <form className="visit-form" onSubmit={submit}>
            <label>Outcome
              <select name="outcome" required defaultValue="">
                <option value="" disabled>Choose…</option>
                {Object.entries(OUTCOMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label>Your name<input name="name" required minLength={2} maxLength={80} autoComplete="name" /></label>
            <label className="whole">Reason<input name="note" required minLength={5} maxLength={300} placeholder="What you checked" /></label>
            {real && <label>Inspector code<input name="code" type="password" required autoComplete="off" /></label>}
            <button type="submit" className="btn primary">Save review</button>
          </form>
          {said && <p role="status">{said}</p>}
        </Modal>
      )}
    </section>
  );
}
