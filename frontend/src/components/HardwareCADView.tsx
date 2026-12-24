import React, { useEffect, useState } from 'react';

const TABS = ['Board', 'Schematic', 'Parts list'] as const;
const FILES = ['tapasshield_edge.kicad_pcb', 'tapasshield_edge.kicad_sch', 'bom.csv'];

// hardware/BOM.csv: quoted fields, "" for a quote, no line breaks inside a field
const parseCsv = (text: string) =>
  text.trim().split(/\r?\n/).map(line =>
    [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map(m => m[1].replace(/^"|"$/g, '').replace(/""/g, '"')));

export const HardwareCADView: React.FC = () => {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Board');
  const [bom, setBom] = useState<string[][]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/bom.csv')
      .then(r => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(t => setBom(parseCsv(t)))
      .catch(e => setError(`Parts list did not load: ${e.message}`));
  }, []);

  return (
    <div className="bg-[#111827] border border-gray-800 rounded-xl p-5 space-y-4 text-gray-200">
      <div>
        <h2 className="text-base font-bold uppercase">Edge board, rev B</h2>
        <p className="text-xs text-gray-400">
          Seven 4-20 mA inputs. Passes KiCad&apos;s electrical and design rules checks. Not yet built or bench tested,
          not certified, and not a safety cut-off. The loop inputs are not isolated.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)} aria-pressed={tab === t}
            className={`px-3 py-1.5 rounded-lg border ${tab === t ? 'bg-cyan-600 text-black border-cyan-500' : 'border-gray-700'}`}>
            {t}
          </button>
        ))}
        {FILES.map(f => (
          <a key={f} href={`/${f}`} download className="px-3 py-1.5 rounded-lg border border-gray-700 underline">{f}</a>
        ))}
      </div>

      {tab === 'Board' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <img src="/pcb_3d_top.png" alt="Board seen from above" className="w-full rounded-lg bg-gray-200" />
          <img src="/pcb_3d_iso.png" alt="Board seen at an angle" className="w-full rounded-lg bg-gray-200" />
        </div>
      )}

      {tab === 'Schematic' && (
        <div className="overflow-auto max-h-[700px] bg-white rounded-lg">
          <img src="/tapasshield_schematic.svg" alt="Schematic" className="min-w-[1600px] w-full" />
        </div>
      )}

      {tab === 'Parts list' && (error ? <p role="alert" className="text-amber-400 text-xs">{error}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead><tr>{bom[0]?.map(h => <th key={h} className="p-2 border-b border-gray-700">{h}</th>)}</tr></thead>
            <tbody>
              {bom.slice(1).map(row => (
                <tr key={row[0] + row[2]}>{row.map((c, i) => <td key={i} className="p-2 border-b border-gray-800">{c}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
};
