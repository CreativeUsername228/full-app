import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Game } from './lib';

const paths = {
  close: 'M6 6l12 12M6 18 18 6',
  add: 'M5 12h14M12 5v14',
  back: 'M20 12H4m7-7-7 7 7 7',
  next: 'M4 12h16m-7-7 7 7-7 7',
  exit: 'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
  menu: 'M3 5h18M3 12h18M3 19h18',
  mouse: 'M5 10a7 7 0 1 1 14 0v4a7 7 0 1 1-14 0zM12 7v3',
  screen: 'M4 4h16q1 0 1 1v10q0 1-1 1H4q-1 0-1-1V5q0-1 1-1ZM12 16v4m-4 0h8',
  book: 'M19 21H6a2 2 0 0 1 0-4h13V3H6a2 2 0 0 0-2 2v14m14-2v4M8 7h7m-7 4h5',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 4 2.83c-.9.4-1 1.2-1 1.9M12 17h.01',
  share: 'M15 6h5v5M10 14 20 6M9 5H5q-2 0-2 2v12q0 2 2 2h12q2 0 2-2v-4',
  save: 'M4 4h13l3 3v13H4zM8 4v6h8V4M8 20v-6h8v6',
  copy: 'M9 9h12v12H9zM15 5V3H3v12h2',
  import: 'M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5',
  check: 'M4 12l5 5 11-11',
  compact: 'M4 8h16M4 16h16M9 2l3 3 3-3M9 22l3-3 3 3',
  convert: 'M3 7h17l-4-4M21 17H4l4 4',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  edit: 'M4 16 17 3l4 4L8 20l-5 1 1-5ZM14 6l4 4',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v6l3 2',
  sliders: 'M3 7h3m4 0h11M3 17h11m4 0h3M6 5h4v4H6zM14 15h4v4h-4z',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2c-6 6-6 14 0 20 6-6 6-14 0-20Z',
  CS2: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0M12 1v6m0 10v6M1 12h6m10 0h6M12 12h.01',
  Valorant: 'M2 4v8l7 8h8L2 4Zm20 0v8l-3 3h-7Z',
  Fortnite: 'M7 3h12l-1 4h-7v4h6v4h-6v6H6L7 3Z',
  Roblox: 'M5 1 23 5l-4 18L1 19ZM10 9l5 1-1 5-5-1Z',
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

export const games: Game[] = ['CS2', 'Valorant', 'Fortnite', 'Roblox'];

export function Brand() {
  return <div className="brand"><img src="/vault.svg" alt="" width="29" height="29" />GCV</div>;
}

export function Modal({ title, onClose, children, busy }: {
  title: string; onClose: () => void; children: ReactNode; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const origin = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (origin instanceof HTMLElement) origin.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={ref} aria-label={title}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onClick={event => { if (!busy && event.target === ref.current) onClose(); }}>
    <div className="dialog-body">
      <div className="row"><h2>{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} disabled={busy} aria-label="Închide"><Icon name="close" /></button>
      </div>
      {children}
    </div>
  </dialog>;
}

export function Guide() {
  const [open, setOpen] = useState(false);
  return <>
    <button className="guide-btn" onClick={() => setOpen(true)} aria-label="Ghid rapid">
      <Icon name="help" /><span>Ghid rapid</span>
    </button>
    {open && <Modal title="Ghid rapid" onClose={() => setOpen(false)}>
      <section><h3><Icon name="mouse" />Profiluri de joc</h3>
        <p>Alege un joc și introdu valorile din setările mouse-ului și ale ecranului. Aplică manual setările în joc.</p></section>
      <section><h3><Icon name="convert" />Conversie</h3>
        <p>Alege un al doilea profil pentru a păstra aceeași distanță la o rotație completă. Pentru Fortnite și Roblox, introdu întâi calibrarea măsurată în joc.</p></section>
      <section><h3><Icon name="history" />Versiuni</h3>
        <p>După salvare, poți compara versiunile și restaura una anterioară. Istoricul se păstrează pe acest dispozitiv.</p></section>
      <section><h3><Icon name="share" />Partajare</h3>
        <p>Conectează-te pentru a genera un cod valabil 24 de ore. Cu un cod primit poți vedea setările și le poți copia în cont dacă autorul permite clonarea.</p></section>
    </Modal>}
  </>;
}

export function Alert({ message, dismiss }: { message: string; dismiss: () => void }) {
  return <div className="alert row" role="alert">{message}
    <button className="icon-btn" aria-label="Închide mesajul" onClick={dismiss}><Icon name="close" /></button>
  </div>;
}
