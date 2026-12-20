import { t } from './nexus/i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Game } from './lib';

const paths = {
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  tasks: 'M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h10M8 11l4 4 10-11',
  calendar: 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h1m4 0h1m-6 3h1',
  note: 'M4 3h16v12l-6 6H4zM14 21v-6h6M8 8h8m-8 4h5',
  star: 'M12 2l3.1 6.5 7.1 1-5.1 5 1.2 7-6.3-3.3-6.3 3.3 1.2-7-5.1-5 7.1-1Z',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l4 2',
  timer: 'M20 14a8 8 0 1 1-16 0 8 8 0 0 1 16 0M9 2h6M12 2v4m6 2 2-2M12 10v4',
  folder: 'M2 6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM3 10h18',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10',
  game: 'M8 6h8c3 0 4 2 5 6l1 5c.5 3-2 4-4 2l-3-3H9l-3 3c-2 2-4.5 1-4-2l1-5c1-4 2-6 5-6M6 11h4m-2-2v4m7-1h.1m2-2h.1',
  cpu: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  drive: 'M3 13l3-9h12l3 9v7H3zM3 13h18m-14 3.5h.1m3 0h.1',
  volume: 'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q7 7 0 14',
  mute: 'M3 9h4l5-5v16l-5-5H3zM16 9l6 6m0-6-6 6',
  up: 'M5 15l7-7 7 7',
  down: 'M5 9l7 7 7-7',
  chevron: 'M9 5l7 7-7 7',
  left: 'M15 5l-7 7 7 7',
  play: 'M6 4l13 8-13 8z',
  pause: 'M7 5v14m10-14v14',
  skip: 'M4 5l11 7-11 7zM19 5v14',
  prev: 'M20 5 9 12l11 7zM5 5v14',
  repeat: 'M4 10a8 8 0 1 1 2 8m-2-14v6h6',
  code: 'M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  pin: 'M8 3h8l-1 7 4 4H5l4-4zM12 14v8',
  workflow: 'M3 3h7v6H3zM14 15h7v6h-7zM6 9v6q0 3 3 3h5M14 5h6m-3-3 3 3-3 3',
  tray: 'M3 15v5h18v-5M12 3v12M7 10l5 5 5-5',
  settings: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a7 5 0 0 1 7-5h2a7 5 0 0 1 7 5v2',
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

export type IconName = keyof typeof paths;
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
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
        <button type="button" className="icon-btn" onClick={onClose} disabled={busy} aria-label={t('Close', 'Închide')}><Icon name="close" /></button>
      </div>
      {children}
    </div>
  </dialog>;
}

export function Guide() {
  const [open, setOpen] = useState(false);
  return <>
    <button className="guide-btn" onClick={() => setOpen(true)} aria-label={t('Quick guide', 'Ghid rapid')}>
      <Icon name="help" /><span>{t('Quick guide', 'Ghid rapid')}</span>
    </button>
    {open && <Modal title={t('Quick guide', 'Ghid rapid')} onClose={() => setOpen(false)}>
      <section><h3><Icon name="mouse" />{t('Game profiles', 'Profiluri de joc')}</h3>
        <p>{t('Select a game and enter your mouse and display settings. Apply the values manually in your game.', 'Alege un joc și introdu valorile din setările mouse-ului și ale ecranului. Aplică manual setările în joc.')}</p></section>
      <section><h3><Icon name="convert" />{t('Conversion', 'Conversie')}</h3>
        <p>{t('Select another profile to match distance per turn. For games other than CS2 and Valorant, first enter measurements from the game.', 'Alege un al doilea profil pentru a păstra aceeași distanță la o rotație completă. Pentru alte jocuri decât CS2 și Valorant, introdu întâi calibrarea măsurată în joc.')}</p></section>
      <section><h3><Icon name="history" />{t('Versions', 'Versiuni')}</h3>
        <p>{t('Compare saved versions and restore a previous one. History stays on this device.', 'După salvare, poți compara versiunile și restaura una anterioară. Istoricul se păstrează pe acest dispozitiv.')}</p></section>
      <section><h3><Icon name="code" />{t('Config & crosshair', 'Config și țintă')}</h3>
        <p>{t('Open a saved profile to store your crosshair code and autoexec.cfg. Preview a past version and save it again to restore it. Export a backup to move your history to another device.',
          'Deschide un profil salvat pentru a păstra codul de țintă și autoexec.cfg. Alege o versiune veche și salveaz-o din nou pentru a o restaura. Exportă o copie pentru a muta istoricul pe alt dispozitiv.')}</p></section>
      <section><h3><Icon name="share" />{t('Sharing', 'Partajare')}</h3>
        <p>{t('Sign in to generate a code valid for 24 hours. You can view settings with a code and copy them to your account if cloning is allowed.', 'Conectează-te pentru a genera un cod valabil 24 de ore. Cu un cod primit poți vedea setările și le poți copia în cont dacă autorul permite clonarea.')}</p></section>
    </Modal>}
  </>;
}

export function Alert({ message, dismiss }: { message: string; dismiss: () => void }) {
  return <div className="alert row" role="alert">{message}
    <button className="icon-btn" aria-label={t('Dismiss message', 'Închide mesajul')} onClick={dismiss}><Icon name="close" /></button>
  </div>;
}
