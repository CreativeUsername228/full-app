import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Modal } from '../ui';
import { t } from './i18n';
import { bytes } from './model';

type Preview = { id: number; root: string; recovery: string; files: { name: string; bytes: number }[]; skipped: number };
type Outcome = { completed: number; skipped: number; saved: number; recovery: string | null };

export function Cleanup() {
  const [days, setDays] = useState('7');
  const [preview, setPreview] = useState<Preview>();
  const [recovery, setRecovery] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'undo' | 'purge'>();
  const [report, setReport] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    invoke<Outcome>('undo_temp', { check: true }).then(result => {
      if (current) setRecovery(result.recovery);
    }).catch(() => {});
    return () => { current = false; };
  }, []);

  async function run(action: 'preview_temp' | 'clean_temp' | 'undo_temp' | 'purge_standby') {
    setBusy(true); setFailed(false); setReport('');
    try {
      if (action === 'preview_temp') {
        const result = await invoke<Preview>(action, { days: Number(days) });
        if (result.files.length) setPreview(result);
        else setReport(t('No eligible files.', 'Nu există fișiere eligibile.'));
        return;
      }
      if (action === 'purge_standby') {
        const released = await invoke<number>(action);
        setReport(t('Measured drop in standby cache', 'Reducerea măsurată a memoriei standby') + ' · ' + bytes(released));
        return;
      }
      const undo = action === 'undo_temp';
      const result = await invoke<Outcome>(action, undo ? { check: false } : { id: preview?.id });
      setRecovery(result.recovery);
      setReport([
        result.completed + (undo ? t(' restored', ' restaurate') : t(' moved', ' mutate')),
        result.skipped + t(' skipped', ' omise'),
        !undo && bytes(result.saved) + t(' saved by compression', ' eliberați prin comprimare'),
      ].filter(Boolean).join(' · '));
    } catch {
      setFailed(true);
      setReport(action === 'purge_standby' ?
        t('Windows denied the purge. It requires the profiling privilege and a supported memory API.', 'Windows a refuzat golirea. Sunt necesare drepturi de profilare și un API de memorie compatibil.') :
        t('Check access to the local Temp folder and scan again. Redirected folders are excluded.', 'Verifică accesul la dosarul Temp local și scanează din nou. Dosarele redirecționate sunt excluse.'));
    } finally {
      if (action !== 'preview_temp') setPreview(undefined);
      setConfirm(undefined); setBusy(false);
    }
  }

  return <div className="nx-stack">
    <div>
      <h3>{t('Temporary files', 'Fișiere temporare')}</h3>
      <p>{t('Move old files to recovery and compress them on NTFS. Each scan covers up to 500 files or 1 GB directly in %TEMP%.',
        'Mută fișierele vechi într-un dosar de recuperare și comprimă-le pe NTFS. Se pot selecta până la 500 de fișiere sau 1 GB direct din %TEMP%.')}</p>
    </div>
    <div className="nx-source">
      <label>{t('Minimum age in days', 'Vechime minimă în zile')}
        <input type="number" value={days} min="1" max="90" onChange={event => setDays(event.target.value)} />
      </label>
      <button className="secondary" disabled={busy || !Number.isInteger(+days) || +days < 1 || +days > 90}
        onClick={() => run('preview_temp')}>{t('Preview files', 'Previzualizează')}</button>
    </div>
    {recovery && <>
      <small>{t('Last recovery folder', 'Ultimul dosar de recuperare')} · {recovery}</small>
      <button className="secondary" disabled={busy} onClick={() => setConfirm('undo')}>
        {t('Undo last cleanup', 'Anulează ultima curățare')}
      </button>
    </>}
    <div className="row nx-wrap nx-standby">
      <div><h3>{t('Standby memory', 'Memorie standby')}</h3>
        <p>{t('Windows can reuse this cache automatically. Purging can slow down the next app launch.', 'Windows refolosește automat această memorie. Golirea poate încetini următoarea pornire a aplicațiilor.')}</p>
      </div>
      <button className="secondary" disabled={busy} onClick={() => setConfirm('purge')}>{t('Clear cache', 'Golește memoria')}</button>
    </div>
    {busy && <p role="status">{t('Working…', 'Se procesează…')}</p>}
    {report && <p role={failed ? 'alert' : 'status'}>{report}</p>}
    {preview && <Modal busy={busy} title={t('Review temporary files', 'Verifică fișierele temporare')} onClose={() => setPreview(undefined)}>
      <strong>{preview.files.length} {t('files', 'fișiere')} · {bytes(preview.files.reduce((sum, file) => sum + file.bytes, 0))} · {preview.skipped} {t('skipped', 'omise')}</strong>
      <p>{preview.root} → {preview.recovery}</p>
      <ul className="nx-confirm-files">{preview.files.map(file => <li key={file.name}>
        <strong>{file.name}</strong> · {bytes(file.bytes)}
      </li>)}</ul>
      <p>{t('Locked or changed files are skipped. Savings depend on compression. Undo is available until NEXUS closes. The recovery folder remains on disk.',
        'Fișierele blocate sau modificate sunt omise. Spațiul eliberat depinde de comprimare. Poți anula până la închiderea NEXUS. Dosarul de recuperare rămâne pe disc.')}</p>
      <button className="primary" disabled={busy} onClick={() => run('clean_temp')}>{busy ? '…' : t('Move and compress', 'Mută și comprimă')}</button>
    </Modal>}
    {confirm && <Modal busy={busy} title={confirm === 'undo' ? t('Restore files?', 'Restaurezi fișierele?') : t('Purge standby memory?', 'Golești memoria standby?')}
      onClose={() => setConfirm(undefined)}>
      <p>{confirm === 'undo' ? t('Move unchanged files back to Temp. Existing files are never overwritten.', 'Mută fișierele nemodificate înapoi în Temp. Fișierele existente nu se suprascriu.') :
        t('This clears the system-wide standby cache once. It needs Windows profiling rights and may increase disk activity.', 'Golește o singură dată memoria standby a sistemului. Sunt necesare drepturi de profilare Windows și poate crește activitatea discului.')}</p>
      <button className="primary" disabled={busy} onClick={() => run(confirm === 'undo' ? 'undo_temp' : 'purge_standby')}>
        {busy ? '…' : confirm === 'undo' ? t('Restore files', 'Restaurează fișierele') : t('Purge once', 'Golește o dată')}
      </button>
    </Modal>}
  </div>;
}

type Hardware = { model: string; gpus: string[]; limit: number | null; eco: boolean | null };
const actions = { limit: '80%', full: '100%', eco: 'Eco · iGPU', standard: 'Standard' };
type Action = keyof typeof actions;

export function Laptop() {
  const [hardware, setHardware] = useState<Hardware>();
  const [next, setNext] = useState<Action>();
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  async function read(change?: Action) {
    setBusy(true); setFailed(false);
    try { setHardware(await invoke<Hardware>('laptop_info', { change })); }
    catch { setFailed(true); setHardware(undefined); }
    finally { setNext(undefined); setBusy(false); }
  }
  useEffect(() => { void read(); }, []);
  function button(action: Action, current: boolean) {
    return <button className="secondary" aria-pressed={current} onClick={() => setNext(action)} disabled={current || busy}>{actions[action]}</button>;
  }
  return <div className="nx-stack">
    <div className="row nx-wrap">
      <strong>{hardware?.model || t('Hardware detection', 'Detectare hardware')}</strong>
      <button className="secondary" disabled={busy} onClick={() => read()}>{t('Refresh', 'Reverifică')}</button>
    </div>
    {busy && <p role="status">{t('Checking OEM support…', 'Verific suportul producătorului…')}</p>}
    {failed && <p role="alert">{t('Cannot verify the current hardware settings. Refresh to check again.', 'Nu pot verifica setările hardware. Reîncearcă verificarea.')}</p>}
    {hardware && <>
      <div>
        <h3>{t('Charge limit', 'Limită de încărcare')}{hardware.limit !== null && ' · ' + hardware.limit + '%'}</h3>
        {hardware.limit !== null ?
          <div className="actions">{button('limit', hardware.limit === 80)}{button('full', hardware.limit === 100)}</div> :
          <p>{t('This device does not expose a readable charge limit through the ASUS WMI interface.', 'Dispozitivul nu raportează o limită de încărcare prin interfața ASUS WMI.')}</p>}
      </div>
      <div>
        <h3>{t('GPU mode', 'Mod GPU')}</h3>
        <p>{hardware.gpus.join(' · ')}</p>
        {hardware.eco !== null ? <div className="actions">{button('eco', hardware.eco)}{button('standard', !hardware.eco)}</div> :
          <p>{t('Switching requires a compatible ASUS ROG or TUF with a readable hybrid GPU mode and only the internal display active on the iGPU.',
            'Comutarea necesită un ASUS ROG sau TUF compatibil, cu mod GPU hibrid detectat și doar ecranul intern activ pe iGPU.')}</p>}
      </div>
    </>}
    {next && <Modal busy={busy} title={t('Apply', 'Aplici') + ' ' + actions[next] + '?'} onClose={() => setNext(undefined)}>
      <p>{next === 'eco' || next === 'standard' ?
        t('Save work and close GPU apps first. The display can flicker and GPU apps may stop. NEXUS does not force a restart or close apps.', 'Salvează lucrul și închide aplicațiile GPU. Ecranul poate pâlpâi, iar aplicațiile GPU se pot opri. NEXUS nu forțează repornirea sau închiderea aplicațiilor.') :
        t('Change the firmware charging limit. The manufacturer’s utility or a restart may reset it.', 'Schimbă limita de încărcare în firmware. Utilitarul producătorului sau o repornire o poate reseta.')}</p>
      <button className="primary" disabled={busy} onClick={() => read(next)}>{busy ? '…' : t('Apply and verify', 'Aplică și verifică')}</button>
    </Modal>}
  </div>;
}
