import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { ThemeToggle } from './theme';
import './index.css';

const FILES = ['tapasshield_edge.kicad_pcb', 'tapasshield_edge.kicad_sch', 'bom.csv'];

// hardware/BOM.csv: quoted fields, "" for a quote, no line breaks inside a field
const parseCsv = (text: string) =>
  text.trim().split(/\r?\n/).map((line) =>
    [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"')));

function Hardware() {
  const [bom, setBom] = useState<string[][]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/bom.csv')
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((t) => setBom(parseCsv(t)))
      .catch((e) => setError(`Parts list did not load: ${e.message}`));
  }, []);

  return (
    <>
      <header className="top">
        <div className="wrap">
          <div className="brand">
            <span className="mark" aria-hidden="true">T</span>
            <div><h1>TapasShield Hardware</h1><small>Edge board, rev B · for viewing only</small></div>
          </div>
          <nav className="views" aria-label="Sections">
            <a href="#board">Board</a><a href="#schematic">Schematic</a><a href="#parts">Parts list</a>
          </nav>
          <ThemeToggle />
        </div>
      </header>
      <main className="wrap stack">
        <p className="note warn">
          Seven 4-20 mA inputs. Passes KiCad&apos;s electrical and design rules checks. Not yet built or bench tested, not
          certified, and not a safety cut-off. The loop inputs are not isolated.
        </p>
        <section className="card" id="board">
          <h3>Board</h3>
          <div className="split even">
            <img src="/pcb_3d_top.png" alt="Board seen from above" />
            <img src="/pcb_3d_iso.png" alt="Board seen at an angle" />
          </div>
        </section>
        <section className="card" id="schematic">
          <h3>Schematic</h3>
          <div className="scroll sheet"><img src="/tapasshield_schematic.svg" alt="Schematic" /></div>
        </section>
        <section className="card" id="parts">
          <h3>Parts list</h3>
          {error ? <p role="alert" className="bad">{error}</p> : (
            <div className="scroll">
              <table>
                <thead><tr>{bom[0]?.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                  {bom.slice(1).map((row) => <tr key={row[0] + row[2]}>{row.map((c, i) => <td key={i}>{c}</td>)}</tr>)}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="card">
          <h3>Design files</h3>
          <p>{FILES.map((f) => <a key={f} className="btn" href={`/${f}`} download>{f}</a>)}</p>
        </section>
      </main>
    </>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><Hardware /></React.StrictMode>);
