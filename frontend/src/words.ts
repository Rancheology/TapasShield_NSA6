import type { Alarm, Summary } from './data';

/** The device's own time for a reading; 0 means it had not yet fetched the time. */
export const when = (ts: number) => (ts ? new Date(ts * 1000).toLocaleString() : 'time unknown');
export const tag = (key: string) => key.replace('_', '-');

export const SHORT: Record<string, string> = {
  PT_101: 'Steam pressure', TT_101: 'Steam temperature', TT_102: 'Flue gas temperature',
  FT_101: 'Steam flow', AT_101: 'Water TDS', LT_101: 'Water level', AT_102: 'Flue gas oxygen',
};

export const STATE_TEXT: Record<string, string> = {
  open_loop: 'Signal lost (under 3.6 mA)',
  over_range: 'Over range (above 21 mA)',
  no_data: 'No reading from converter',
  not_fitted: 'Not fitted on this boiler',
};

export const REASONS: Record<string, string> = {
  maintenance: 'Planned maintenance', cleaning: 'Cleaning', repair: 'Repair',
  calibration: 'Sensor check or calibration', hydraulic_test: 'Hydraulic test',
};

const TEXT: Record<string, [title: string, todo: string]> = {
  OVERPRESSURE: ['Pressure above the rated limit', 'Follow your over-pressure procedure now.'],
  LOW_WATER: ['Water level is low', 'Follow your low-water procedure now.'],
  STEAM_TEMPERATURE_ABOVE_RATING: ['Steam is hotter than the rated pressure allows',
    'Treat pressure as too high until it is checked on the gauge.'],
  PRESSURE_TEMPERATURE_MISMATCH: ['Pressure and steam temperature disagree',
    'A sensor may be wrong or faked. Compare with the dial gauge.'],
  OPEN_LOOP: ['Signal lost', 'Check the wire and the transmitter.'],
  OVER_RANGE: ['Signal out of range', 'Check the transmitter and its wiring.'],
  NO_DATA: ['No reading from the converter', 'Check the monitoring box.'],
  RATING_MISMATCH: ['Box and register disagree on rated pressure', 'Have the registration checked.'],
  FITTED_INPUTS_MISMATCH: ['Box and register disagree on fitted sensors', 'Have the registration checked.'],
  ENCLOSURE_TAMPER: ['Box lid open or tamper wire cut', 'Close the box and record who opened it.'],
  RECORD_ALTERED: ['Stored record changed after signing', 'Do not rely on this record.'],
};

export function alarmTitle(a: Pick<Alarm, 'code'> & { channel?: string | null }) {
  const title = TEXT[a.code]?.[0] ?? a.code.replace(/_/g, ' ');
  return a.channel && ['OPEN_LOOP', 'OVER_RANGE', 'NO_DATA'].includes(a.code)
    ? `${SHORT[a.channel]}: ${title.toLowerCase()}` : title;
}
export const alarmAction = (code: string) => TEXT[code]?.[1] ?? '';

export const fittedText = (missing: string[]) =>
  `${7 - missing.length} of 7 sensors fitted` +
  (missing.length ? `, missing ${missing.map(tag).join(', ')} (not checked)` : '');

export const exceptionRecords = (s: Summary) => s.exceptions.reduce((n, e) => Math.max(n, e.records), 0);
export const OUTCOMES: Record<string, string> = {
  false_alarm: 'False alarm', accepted: 'Accepted service work', follow_up: 'Needs follow-up',
};
export const targetTitle = (target: string) =>
  target === 'SILENCE' ? 'Box sent nothing' : target === 'HEAVY_VISIT_USE' ? 'Heavy service visit use' : alarmTitle({ code: target });
export const channelList = (channels?: string[]) => (channels?.length ? `${channels.map(tag).join(', ')} · ` : '');
export const alarmLabel = (a: Alarm) => alarmTitle(a) +
  (a.review ? ` (${OUTCOMES[a.review].toLowerCase()})` : a.service ? ' (during service)' : '');
/** Still asking for attention: not closed by an inspector, and not accounted for by a service visit. */
export const isOpen = (a: Alarm) => a.review === 'follow_up' || (!a.review && !a.service);
