import { t, locale } from './nexus/i18n';
import { useEffect, useState, type FormEvent } from 'react';
import type { Profile } from './lib';
import { Icon, Modal } from './ui';
import {
  cloneShare, createShare, listShares, normalizeShareCode, redeemShare, remainingShareTime,
  revokeShare, type ShareCode, type SharePreview,
} from './share-codes';

function Expiry({ value }: { value: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  const remaining = remainingShareTime(value, now);
  if (remaining === null) return <span>{t('Invalid date', 'Dată invalidă')}</span>;
  if (!remaining) return <span className="warning">{t('Expired (24 h)', 'Expirat (24 h)')}</span>;
  const minutes = Math.ceil(remaining / 60000);
  return <span>{t('Expires on', 'Expiră pe')} <time dateTime={value}>{new Date(value).toLocaleString(locale)}</time>
    {' · '}{Math.floor(minutes / 60)} h {minutes % 60} {t('min left', 'min rămase')}</span>;
}

function Codes({ profile, close }: { profile: Profile; close: () => void }) {
  const [allowClone, setAllowClone] = useState(true);
  const [shares, setShares] = useState<ShareCode[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState('');
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(''), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  useEffect(() => {
    let alive = true;
    listShares().then(items => { if (alive) setShares(items); })
      .catch(error => { if (alive) setMessage(error.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  async function changeCode(id?: string) {
    setBusy(true);
    setMessage('');
    try {
      if (id) {
        await revokeShare(id);
        setShares(current => current.map(s => s.id === id ? { ...s, revoked_at: new Date().toISOString() } : s));
        setMessage(t('Code revoked.', 'Cod revocat.'));
      } else {
        const share = await createShare(profile.id, allowClone);
        setShares(current => [share, ...current]);
        setMessage(t('Code created for the saved version.', 'Cod creat pentru versiunea salvată.'));
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('Could not update codes.', 'Nu am putut actualiza codurile.'));
    } finally { setBusy(false); }
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
      setMessage(t('Code copied.', 'Cod copiat.'));
    } catch { setMessage(t('Select and copy the code manually. Clipboard access is unavailable.', 'Copierea nu este disponibilă. Selectează și copiază codul manual.')); }
  }

  return <Modal title={t('Share profile', 'Partajează profilul')} onClose={close} busy={busy}>
    <p>{t('This code grants 24 hours of access to the latest saved version of', 'Codul oferă acces timp de 24 de ore la ultima versiune salvată a profilului')} <strong>{profile.name}</strong>.</p>
    <label className="toggle">{t('Allow cloning in the app', 'Permite clonarea în aplicație')}
      <input type="checkbox" role="switch" checked={allowClone} onChange={e => setAllowClone(e.target.checked)} />
    </label>
    {!allowClone && <p>{t('The recipient can copy the displayed values manually.', 'Destinatarul poate copia manual valorile afișate.')}</p>}
    <button className="primary" disabled={busy || loading} onClick={() => changeCode()}>{t('Generate code', 'Generează cod')}</button>
    <p role="status">{message}</p>
    <section className="codes">
      <h3>{t('Account codes', 'Codurile contului')}</h3>
      {loading ? <p role="status">{t('Loading…', 'Se încarcă…')}</p> : !shares.length && !message ? <p>{t('You haven’t generated any codes.', 'Nu ai generat încă niciun cod.')}</p> :
        shares.map(share => <article key={share.id}>
          <div className="row">
            <code>{share.code}</code>
            {!share.revoked_at && <button className="secondary" onClick={() => copy(share.code)}>
              <Icon name={copied === share.code ? 'check' : 'copy'} size={15} />{copied === share.code ? t('Copied', 'Copiat') : t('Copy', 'Copiază')}
            </button>}
          </div>
          <p>{share.revoked_at ? t('Revoked', 'Revocat') : <Expiry value={share.expires_at} />}</p>
          <div className="row"><p>{share.allow_clone ? t('Cloning allowed', 'Clonare permisă') : t('View only', 'Doar vizualizare')} · {share.use_count}
            {share.max_uses === null ? '' : ' / ' + share.max_uses} {t('uses', 'utilizări')}</p>
            {!share.revoked_at && <button className="revoke" disabled={busy} onClick={() => changeCode(share.id)}>{t('Revoke', 'Revocă')}</button>}
          </div>
        </article>)}
    </section>
  </Modal>;
}

export function ShareProfile({ profile, disabled }: { profile: Profile; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="secondary" disabled={disabled} onClick={() => setOpen(true)}><Icon name="share" size={16} />{t('Share', 'Partajează')}</button>
    {open && <Codes profile={profile} close={() => setOpen(false)} />}
  </>;
}

export function ImportShare({ onImported, disabled }: { onImported: (profile: Profile) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<SharePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      if (!preview) setPreview(await redeemShare(code));
      else if (preview.allow_clone) {
        onImported(await cloneShare(preview));
        setOpen(false);
        setPreview(null);
        setCode('');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('Could not import profile.', 'Nu am putut importa profilul.'));
    } finally { setBusy(false); }
  }

  return <>
    <button disabled={disabled} onClick={() => { setMessage(''); setOpen(true); }}>
      <Icon name="import" />{t('Import with code', 'Importă prin cod')}
    </button>
    {open && <Modal title={t('Import with code', 'Importă prin cod')} onClose={() => setOpen(false)} busy={busy}>
      <form onSubmit={submit}>
        <label>{t('Share code', 'Cod de partajare')}<input className="code-input" value={code} onChange={e => {
          setCode(normalizeShareCode(e.target.value));
          setMessage('');
          setPreview(null);
        }} placeholder="GCV-XXXX-XXXX" disabled={busy} maxLength={13} autoComplete="off" required /></label>
        {!preview && <p>{t('Verification counts toward any usage limit.', 'Verificarea consumă o utilizare dacă există o limită.')}</p>}
        {preview && <section className="preview">
          <h3>{preview.payload.name} · {preview.payload.game}</h3>
          <p>{preview.payload.mouse_model || t('Unspecified mouse', 'Mouse nespecificat')} · {preview.payload.dpi} {t('DPI · sensitivity', 'DPI · sensibilitate')} {preview.payload.sensitivity}</p>
          <p>{preview.payload.custom_width} × {preview.payload.custom_height} · {preview.payload.refresh_rate} Hz</p>
          <p><Expiry value={preview.expires_at} /></p>
        </section>}
        {preview && !preview.allow_clone ? <p>{t('The owner only allows viewing.', 'Proprietarul permite doar vizualizarea.')}</p> :
          <button className="primary" disabled={busy}>{busy ? t('Checking…', 'Se verifică…') : preview ? t('Clone as new profile', 'Clonează ca profil nou') : t('Check and preview', 'Verifică și previzualizează')}</button>}
        <p role="status">{message}</p>
      </form>
    </Modal>}
  </>;
}
