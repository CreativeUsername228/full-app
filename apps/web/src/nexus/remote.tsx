import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Icon } from '../ui';
import { t } from './i18n';
import { pairingQR } from './pairing-qr';
import type { Notify } from './model';

type Status = { addresses: string[]; url: string | null; seconds: number };

function PairingCode({ url }: { url: string }) {
  const path = useMemo(() => pairingQR(url).map((row, y) =>
    row.map((dark, x) => dark ? 'M' + x + ' ' + y + 'h1v1h-1z' : '').join('')).join(''), [url]);
  return <svg role="img" aria-label={t('Pair phone', 'Conectează telefonul')} viewBox="-4 -4 41 41"
    width="246" height="246" shapeRendering="crispEdges">
    <rect x="-4" y="-4" width="41" height="41" fill="white"/>
    <path d={path} fill="black"/>
  </svg>;
}

export function Remote({ notify }: { notify: Notify }) {
  const [state, setState] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [address, setAddress] = useState('');
  const [show, setShow] = useState(false);
  const selected = state?.addresses.includes(address) ? address : state?.addresses[0];

  useEffect(() => {
    if (busy) return;
    let active = true;
    function read() {
      invoke<Status>('remote_session', { action: 'status' }).then(value => {
        if (active) { setState(value); setFailed(false); }
      }).catch(() => { if (active) setFailed(true); });
    }
    read();
    const handle = window.setInterval(read, 15000);
    return () => { active = false; clearInterval(handle); };
  }, [busy]);

  async function toggle() {
    const action = state?.url ? 'stop' : 'start';
    setBusy(true);
    try {
      setState(await invoke<Status>('remote_session', { action, address: selected }));
      setShow(action === 'start');
    } catch { notify(t('Could not change the remote. Check your private network.', 'Nu am putut modifica telecomanda. Verifică rețeaua privată.'), true); }
    finally { setBusy(false); }
  }

  return <section className="nx-panel nx-stack">
    <h2><Icon name="globe"/>{t('Phone remote', 'Telecomandă mobilă')}</h2>
    <p>{t('Control audio, playback and power plans over a trusted private Wi-Fi network. HTTP is unencrypted. Anyone with the QR code on this network can control your PC until you stop the session or it expires in one hour.',
      'Controlează sunetul, redarea și planurile de alimentare pe o rețea Wi-Fi privată de încredere. HTTP nu este criptat. Oricine are codul QR în această rețea poate controla PC-ul până oprești sesiunea sau expiră după o oră.')}</p>
    {failed && <p role="alert">{t('Remote status unavailable.', 'Starea telecomenzii nu este disponibilă.')}</p>}
    {!state ? !failed && <p role="status">{t('Checking network…', 'Verific rețeaua…')}</p> :
      state.url ? <div className="nx-remote">
        {show && <PairingCode url={state.url}/>}
        <div className="nx-stack">
          <strong>{t('Active', 'Activă')} · {Math.ceil(state.seconds / 60)} min</strong>
          <p>{t('Scan with your phone on the same network. Windows Firewall may block incoming connections.', 'Scanează cu telefonul pe aceeași rețea. Paravanul de protecție Windows poate bloca accesul.')}</p>
          <div className="actions">
            <button className="secondary" onClick={() => setShow(!show)}>{show ? t('Hide QR', 'Ascunde QR') : t('Show QR', 'Arată QR')}</button>
            <button disabled={busy} className="primary" onClick={toggle}>{t('Stop remote', 'Oprește telecomanda')}</button>
          </div>
        </div>
      </div> :
      !selected ? <p role="status">{t('Connect this PC to a private IPv4 network first.', 'Conectează PC-ul la o rețea IPv4 privată.')}</p> :
      <div className="nx-source">
        <label>{t('Local address', 'Adresă locală')}<select value={selected} onChange={e => setAddress(e.target.value)}>
          {state.addresses.map(ip => <option key={ip}>{ip}</option>)}
        </select></label>
        <button className="secondary" disabled={busy || failed} onClick={toggle}>{t('Start one-hour session', 'Pornește sesiunea de o oră')}</button>
      </div>}
  </section>;
}
