import { useEffect, useState } from 'react';

export type Source = 'sim' | 'device';
export type Channel = { label: string; unit: string; ma: number | null; value: number | null; state: string };
export type Alarm = { code: string; channel: string | null; safety: boolean; service?: number; review?: string };
export type Visit = {
  n: number; altered: boolean; name?: string; reason?: string; details?: string; start: number; end: number;
  logged_at?: number; late?: boolean; state?: 'upcoming' | 'open' | 'ended'; silences?: number;
  events?: (Exception & { counted: boolean })[];
};
export type Rec = {
  seq: number; ts: number; received_at: number; hash: string; chain_ok: boolean; altered: boolean;
  source: string; signature: string; raw_hash: string; prev_hash?: string; visit?: number | null; channels: Record<string, Channel>; alarms: Alarm[]; online?: boolean;
};
export type Exception = {
  code: string; safety: boolean; records: number; first_seq: number; first_ts: number; last_seq: number; last_ts: number;
  channel: string | null; service: boolean; follow_up?: boolean; review?: number; closed?: boolean;
};
export type Review = {
  n: number; altered: boolean; target?: string; channel?: string | null; service?: boolean; upto?: number; outcome?: string; name?: string; note?: string; at?: number;
};
export type Summary = {
  boiler_id: string; status: string; silent_since: number | null; exceptions: Exception[]; note: string;
  reviewed: Exception[]; reviews: Review[]; heavy_visit_review: string | null;
  service_events: Exception[]; visits: Visit[]; busiest_week_hours: number; heavy_visit_use: boolean;
  audit: {
    records: number; intact: boolean; altered: { seq: number }[]; gaps: { after_seq: number; seq: number }[];
    silences: { seq: number; from_ts: number; to_ts: number; visit: number | null; review: string | null }[];
    review_log: { ok: boolean; altered: number[]; missing: number[]; tip_hash: string };
    visit_log: { ok: boolean; altered: number[]; missing: number[]; tip_hash: string }; newest_removed: number; rated_bar: number;
    not_fitted: string[]; rating_changes: { after_seq: number; old_bar: number; new_bar: number; at: number }[];
    tip: { seq: number; hash: string }; key_fingerprint: string | null; public_key_pem: string | null;
  };
};
export type Boiler = { id: string; latest: Rec | null; records: Rec[]; summary: Summary };

export const apiBase = (source: Source) => (source === 'sim' ? '/api/sim' : '/api/device');

export async function getJson(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

/** Polls one boiler. `bump` changes when a simulator button is pressed, to refresh at once. */
export function useBoiler(source: Source, chosen: string, bump: number) {
  const [ids, setIds] = useState<string[]>([]);
  const [mode, setMode] = useState('normal');
  const [data, setData] = useState<(Boiler & { source: Source }) | null>(null);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState<Source | null>(null);

  useEffect(() => {
    let stop = false;
    let timer: number;
    const poll = async () => {
      try {
        const list = await getJson(apiBase(source));
        if (stop) return;
        setIds(list.devices);
        if (list.mode) setMode(list.mode);
        const id = list.devices.includes(chosen) ? chosen : list.devices[0];
        if (id) {
          const base = `${apiBase(source)}/${encodeURIComponent(id)}`;
          const [latest, records, summary] = await Promise.all([
            getJson(`${base}/latest`), getJson(`${base}/records?limit=200`), getJson(`${base}/summary`),
          ]);
          if (stop) return;
          setData({ source, id, latest: latest.latest, records: records.records, summary });
        }
        setLoaded(source);
        setError('');
      } catch {
        if (!stop) setError('Cannot reach the server. What you see may be out of date.');
      }
      if (!stop) timer = window.setTimeout(poll, source === 'sim' ? 2000 : 3000);
    };
    poll();
    return () => { stop = true; window.clearTimeout(timer); };
  }, [source, chosen, bump]);

  // Never show one source's readings under the other's label.
  const boiler = data && data.source === source && (!chosen || data.id === chosen || !ids.includes(chosen)) ? data : null;
  return { ids: loaded === source ? ids : [], boiler, mode, error, loading: loaded !== source };
}
