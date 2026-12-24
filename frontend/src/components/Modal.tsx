import { useEffect, useRef, type ReactNode } from 'react';

export default function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="modal" onClose={onClose} aria-label={title}>
      <div className="card-head">
        <h3>{title}</h3>
        <button type="button" className="btn no-print" onClick={() => ref.current?.close()}>Close</button>
      </div>
      {children}
    </dialog>
  );
}
