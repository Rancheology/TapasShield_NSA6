import { useEffect, useState } from 'react';

const STATE_TEXT: Record<string, string> = {
  open_loop: 'Loop open (under 3.6 mA)',
  over_range: 'Over range (above 21 mA)',
  no_data: 'No reading from converter',
  not_fitted: 'Not fitted on this boiler',
};

// The device's own time for a reading; 0 means it had not yet fetched the time.
const measured = (ts: number) => (ts ? new Date(ts * 1000).toLocaleString() : 'time unknown');

const fittedText = (missing: string[]) =>
  `${7 - missing.length} of 7 sensors fitted` +
  (missing.length ? `, missing ${missing.join(', ').replace(/_/g, '-')} (not checked)` : '');

async function getJson(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

export default function LiveDeviceView() {
  const [ids, setIds] = useState<string[]>([]);
  const [chosen, setChosen] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const id = chosen || ids[0] || '';

  useEffect(() => {
    let stop = false;
    let timer: number;
    const poll = async () => {
      try {
        const { devices } = await getJson('/api/device');
        if (stop) return;
        setIds(devices);
        const current = chosen || devices[0];
        if (current) {
          const base = `/api/device/${encodeURIComponent(current)}`;
          const [latest, records, summary] = await Promise.all([
            getJson(`${base}/latest`), getJson(`${base}/records?limit=20`), getJson(`${base}/summary`),
          ]);
          if (stop) return;
          setData({ id: current, latest: latest.latest, records: records.records, summary });
        }
        setError('');
      } catch {
        if (!stop) setError('Cannot reach the server. Values below may be out of date.');
      }
      if (!stop) timer = window.setTimeout(poll, 3000);
    };
    poll();
    return () => { stop = true; window.clearTimeout(timer); };
  }, [chosen]);

  const view = data?.id === id ? data : null;
  const latest = view?.latest;
  const summary = view?.summary;

  return (
    <div className="space-y-5 text-sm text-gray-200">
      {error && <p role="alert" className="p-3 rounded-lg border border-amber-600 bg-amber-950/60">{error}</p>}
      {!ids.length && !error && (
        <p className="p-4 rounded-lg border border-gray-700">
          No device is registered yet. See README, “Connect a device”.
        </p>
      )}
      {ids.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <label>
            Device{' '}
            <select value={id} onChange={(e) => setChosen(e.target.value)}
              className="bg-gray-900 border border-gray-700 rounded px-2 py-1">
              {ids.map((d) => <option key={d}>{d}</option>)}
            </select>
          </label>
          {latest && (
            <span role="status" className={latest.online ? 'text-emerald-400' : 'text-red-400 font-bold'}>
              {latest.online ? 'Online' : 'OFFLINE: showing the last record received'} · record #{latest.seq} ·
              measured {measured(latest.ts)}
            </span>
          )}
          {latest && latest.ts > 0 && latest.received_at - latest.ts > 60 && (
            <span role="alert" className="px-2 py-0.5 rounded border border-amber-500 text-amber-300">
              Old reading: the device is still sending its backlog
            </span>
          )}
          {latest?.altered && (
            <span role="alert" className="px-2 py-0.5 rounded border border-red-500 text-red-400">
              Stored record was altered; its values are not shown
            </span>
          )}
          {latest?.source === 'test_sender' && (
            <span className="px-2 py-0.5 rounded border border-amber-500 text-amber-300">
              Test sender on a computer, not a real device
            </span>
          )}
        </div>
      )}

      {summary?.audit.altered.length > 0 && (
        <div role="alert" className="p-4 rounded-xl border-4 border-red-500 bg-red-950">
          <div className="text-2xl font-black text-red-400">RECORD ALTERED AFTER SIGNING</div>
          <div className="text-base">
            Record {summary.audit.altered.map((a: any) => `#${a.seq}`).join(', ')} no longer matches the device&apos;s
            signature. Someone changed the stored data.
          </div>
        </div>
      )}

      {latest && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {Object.entries<any>(latest.channels).map(([key, c]) => (
            <div key={key} className={`p-3 rounded-lg border ${c.state === 'ok' || c.state === 'not_fitted' ? 'border-gray-700' : 'border-red-600 bg-red-950/40'}`}>
              <div className="text-xs text-gray-400">{key.replace('_', '-')} · {c.label}</div>
              <div className="text-xl font-bold">
                {c.value === null ? 'Unavailable' : `${c.value} ${c.unit}`}
              </div>
              <div className="text-xs text-gray-400">
                {c.state === 'ok' ? `${c.ma.toFixed(2)} mA` : STATE_TEXT[c.state]}
              </div>
            </div>
          ))}
        </div>
      )}

      {summary && (
        <div className="p-4 rounded-lg border border-gray-700 space-y-2">
          <div className={`font-bold ${summary.status === 'NO_EXCEPTIONS_RECORDED' ? 'text-emerald-400' : 'text-red-400'}`}>
            {summary.status.replace(/_/g, ' ')}
            <span className={`ml-3 text-lg ${summary.audit.not_fitted.length ? 'text-amber-300' : 'text-gray-400'}`}>
              {fittedText(summary.audit.not_fitted)}
            </span>
          </div>
          {summary.silent_since && (
            <div role="alert" className="text-lg font-bold text-red-400">
              No data is arriving. Nothing received since {measured(Math.floor(summary.silent_since))}.
            </div>
          )}
          <div className="text-base">
            {summary.audit.records} stored records.{' '}
            {summary.audit.altered.length
              ? `${summary.audit.altered.length} altered after signing.`
              : 'All signatures match.'}{' '}
            {summary.audit.gaps.length > 0 && `${summary.audit.gaps.length} gap(s) in the chain. `}
            {summary.audit.newest_removed > 0 && `${summary.audit.newest_removed} newest record(s) removed.`}
          </div>
          {summary.audit.rating_changes.map((c: any) => (
            <div key={c.at} className="text-base font-bold text-amber-300">
              Rated pressure changed from {c.old_bar} to {c.new_bar} bar on {measured(Math.floor(c.at))}. Records up to #
              {c.after_seq} are still judged at {c.old_bar} bar.
            </div>
          ))}
          {summary.audit.silences.map((s: any) => (
            <div key={s.seq}>No readings from {measured(s.from_ts)} to {measured(s.to_ts)}</div>
          ))}
          <div className="text-base font-mono text-gray-400">
            Note these down to check later: record #{summary.audit.tip.seq}, hash{' '}
            <span title={summary.audit.tip.hash}>{summary.audit.tip.hash.slice(0, 16)}</span>,
            device key {summary.audit.key_fingerprint}, rated {summary.audit.rated_bar} bar,{' '}
            {fittedText(summary.audit.not_fitted)}
          </div>
          {summary.audit.altered.length > 0 && (
            <div className="text-lg font-bold text-red-400">
              The counts below leave out altered record {summary.audit.altered.map((a: any) => `#${a.seq}`).join(', ')}: its
              contents can no longer be trusted.
            </div>
          )}
          {summary.exceptions.map((e: any) => (
            <div key={e.code} className="text-base">
              {e.code.replace(/_/g, ' ')}: {e.records} record(s), #{e.first_seq} to #{e.last_seq} ·{' '}
              {measured(e.first_ts)} to {measured(e.last_ts)}
            </div>
          ))}
          <div className="text-xs text-gray-400">{summary.note}</div>
        </div>
      )}

      {view?.records.length > 0 && (
        <table className="w-full text-lg text-left">
          <thead className="text-gray-400">
            <tr><th className="py-2">Record</th><th>Measured</th><th>Alarms</th><th>Hash</th></tr>
          </thead>
          <tbody>
            {view.records.map((r: any) => (
              <tr key={r.seq} className={`border-t border-gray-800 ${r.altered ? 'bg-red-950 font-bold text-red-400' : ''}`}>
                <td className="py-2">#{r.seq}{!r.chain_ok && ' (gap)'}</td>
                <td>{r.altered ? 'left out of the counts' : measured(r.ts)}</td>
                <td>{r.alarms.map((a: any) => a.code.replace(/_/g, ' ')).join(', ') || 'none'}</td>
                <td className="font-mono" title={r.hash}>{r.hash.slice(0, 8)}…</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
