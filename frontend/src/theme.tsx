import { useEffect, useState } from 'react';

export const stored = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
export const store = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };

export function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    store('theme', dark ? 'dark' : 'light');
  }, [dark]);
  return (
    <button type="button" className="theme" role="switch" aria-checked={dark} aria-label="Dark mode" onClick={() => setDark(!dark)}>
      <span className="theme-track"><span className="theme-knob">{dark ? '☾' : '☀'}</span></span>
      <span>Dark mode</span>
    </button>
  );
}
