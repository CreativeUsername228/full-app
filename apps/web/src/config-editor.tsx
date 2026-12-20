import { useRef, useState } from 'react';
import { locale, t } from './nexus/i18n';
import { Icon, Modal } from './ui';
import {
  backupConfigs, emptyConfig, importConfigs, loadConfigs, maxBackupBytes, maxConfigBytes,
  prependConfigs, sameConfig, versionOf, type Config, type ConfigVersion,
} from './config-history';

function download(name: string, text: string, mime: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: mime }));
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

type Props = { owner: string; profile: string; dirty: boolean; onDirty: (value: boolean) => void };

export function ConfigEditor({ owner, profile, dirty, onDirty }: Props) {
  const [versions, setVersions] = useState<ConfigVersion[] | null>(() => {
    try { return loadConfigs(owner, profile); }
    catch { return null; }
  });
  const [draft, setDraft] = useState<Config>(versions?.[0] ?? emptyConfig);
  const [preview, setPreview] = useState<ConfigVersion | null>(null);
  const [incoming, setIncoming] = useState<ConfigVersion[] | null>(null);
  const [note, setNote] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const current = versions?.[0] ?? emptyConfig;
  const hasContent = !!(draft.autoexec.trim() || draft.crosshair.trim());
  const configChanged = draft.autoexec !== current.autoexec;

  function edit(value: Config) {
    setStatus('');
    setError('');
    setDraft(value);
    onDirty(!sameConfig(value, current));
  }

  function save() {
    if (!versions) return;
    try {
      const additions = incoming ?? [versionOf(draft, note)];
      const next = prependConfigs(owner, profile, versions, additions);
      setVersions(next);
      setDraft(next[0]);
      setNote('');
      setPreview(null);
      onDirty(false);
      setError('');
      setStatus(t('Saved locally.', 'Salvat local.'));
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : '';
      if (reason === 'stale') setError(t('Another tab changed this config. Export your edits and reopen the tab.', 'Altă filă a schimbat configurația. Exportă modificările și redeschide fila.'));
      else if (reason === 'config') setError(t('Use plain text up to 512 KB.', 'Folosește text simplu de cel mult 512 KB.'));
      else setError(t('Could not save. Check available storage. A backup can hold up to 8 MB.', 'Salvarea a eșuat. Verifică spațiul liber. O copie poate conține cel mult 8 MB.'));
    } finally { setIncoming(null); }
  }

  async function read(input: File) {
    if (!versions) return;
    setReading(true);
    setError('');
    setStatus('');
    try {
      const json = /\.json$/i.test(input.name);
      if (json && dirty) {
        setError(t('Save or cancel your changes before importing a backup.', 'Salvează sau anulează modificările înainte de a importa o copie.'));
        return;
      }
      if (input.size > (json ? maxBackupBytes : maxConfigBytes)) throw new Error();
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await input.arrayBuffer());
      if (json) {
        const additions = importConfigs(text, versions);
        if (additions.length) setIncoming(additions);
        else setStatus(t('All versions are already here.', 'Toate versiunile sunt deja aici.'));
      } else {
        if (!/\.cfg$/i.test(input.name) || !text.trim() || text.includes('\0')) throw new Error();
        edit({ ...draft, autoexec: text });
        setPreview(null);
        setStatus(t('File loaded into the editor. Review it before saving.', 'Fișier încărcat în editor. Verifică-l înainte de salvare.'));
      }
    } catch {
      setError(t('Choose a UTF-8 .cfg file up to 512 KB or a valid GCV config backup up to 8 MB.',
        'Alege un fișier .cfg UTF-8 de cel mult 512 KB sau o copie GCV validă de cel mult 8 MB.'));
    } finally { setReading(false); }
  }

  async function copy(value: string) {
    setError('');
    setStatus('');
    try {
      await navigator.clipboard.writeText(value);
      setStatus(t('Copied.', 'Copiat.'));
    } catch { setError(t('Clipboard unavailable. Select the text and copy manually.', 'Clipboard indisponibil. Selectează textul și copiază-l manual.')); }
  }

  if (!versions) return <p className="warning" role="alert">{t('Local config history is unreadable. Your stored data has been left intact.', 'Istoricul local nu poate fi citit. Datele stocate au rămas intacte.')}</p>;
  const modified = dirty && !preview;
  return <section className="config-editor">
    <div className="config-source">
      <div className="row">
        <h2><Icon name="CS2" />{t('Crosshair code', 'Cod de țintă')}</h2>
        <button disabled={!draft.crosshair.trim()} onClick={() => copy(draft.crosshair)}>
          <Icon name="copy" size={16} />{t('Copy code', 'Copiază codul')}
        </button>
      </div>
      <input type="text" aria-label={t('Crosshair code', 'Cod de țintă')} spellCheck={false} autoComplete="off"
        maxLength={2048} value={draft.crosshair} disabled={reading}
        placeholder={t('Paste a code from your game', 'Lipește codul din joc')}
        onChange={e => { setPreview(null); edit({ ...draft, crosshair: e.target.value }); }} />
      <div className="row">
        <h2><Icon name="code" />autoexec.cfg</h2>
        <div className="actions">
          <button disabled={!draft.autoexec} onClick={() => copy(draft.autoexec)}><Icon name="copy" size={16} />{t('Copy text', 'Copiază textul')}</button>
          <button disabled={!draft.autoexec} onClick={() => download('autoexec.cfg', draft.autoexec, 'text/plain;charset=utf-8')}>
            <Icon name="tray" size={16} />{t('Export .cfg', 'Exportă .cfg')}
          </button>
        </div>
      </div>
      <textarea aria-label="autoexec.cfg" spellCheck={false} value={draft.autoexec} disabled={reading}
        placeholder={t('Enter commands or import a .cfg file', 'Scrie comenzi sau importă un fișier .cfg')}
        onChange={e => { setPreview(null); edit({ ...draft, autoexec: e.target.value }); }} />
      {preview && <p>{t('Saving this version creates a new entry and keeps the current one.', 'Restaurarea creează o versiune nouă și o păstrează pe cea curentă.')}</p>}
      {dirty && <input aria-label={t('Version note', 'Notă pentru versiune')} maxLength={120} value={note}
        placeholder={t('Describe your changes (optional)', 'Descrie modificările (opțional)')}
        onChange={e => setNote(e.target.value)} />}
      <div className="actions">
        <button className="primary" disabled={!dirty || !hasContent || reading} onClick={save}>
          <Icon name={preview ? 'history' : 'save'} />{preview ? t('Restore as new version', 'Restaurează ca versiune nouă') : t('Save version', 'Salvează versiunea')}
        </button>
        {dirty && <button onClick={() => { edit(current); setPreview(null); setNote(''); }}>{t('Cancel', 'Anulează')}</button>}
      </div>
      {status && <p role="status">{status}</p>}
      {error && <p className="warning" role="alert">{error}</p>}
    </div>
    <aside className="config-library">
      <h2><Icon name="history" />{t('Config history', 'Istoric configurație')}</h2>
      <p>{t('Saved only on this device. Share codes exclude these files. Export a backup to transfer all saved versions.',
        'Salvat doar pe acest dispozitiv. Codurile de partajare exclud aceste fișiere. Exportă o copie pentru a transfera toate versiunile salvate.')}</p>
      <div className="actions">
        <button className="secondary" disabled={reading || configChanged || !!preview} onClick={() => file.current?.click()}>
          <Icon name="import" size={16} />{reading ? t('Reading…', 'Se citește…') :
            dirty ? t('Import .cfg', 'Importă .cfg') : t('Import .cfg or backup', 'Importă .cfg sau copie')}
        </button>
        <button disabled={!versions.length} onClick={() => download('gcv-config.json', backupConfigs(versions), 'application/json')}>
          <Icon name="tray" size={16} />{t('Back up', 'Exportă copia')}
        </button>
        <input ref={file} type="file" className="config-picker" accept={dirty ? '.cfg' : '.cfg,.json'}
          aria-label={t('Import config', 'Importă configurația')} onChange={event => {
            const selected = event.target.files?.[0];
            event.target.value = '';
            if (selected) void read(selected);
          }} />
      </div>
      {modified && <p>{t('Save or cancel your edits before importing a backup or previewing another version.', 'Salvează sau anulează modificările înainte de importul unei copii sau de previzualizarea altei versiuni.')}</p>}
      {!versions.length ? <p>{t('Save a code or config to start your history.', 'Salvează un cod sau o configurație pentru a începe istoricul.')}</p> :
        <div className="versions">
          {versions.map((item, index) => <button key={item.id} disabled={reading || modified}
            aria-pressed={!modified && item.id === (preview ?? versions[0]).id}
            onClick={() => { edit(item); setPreview(index && !sameConfig(item, current) ? item : null); setNote(''); }}>
            <strong>v{versions.length - index} {index === 0 && t('· Current', '· Curentă')}</strong>
            {item.note && <span>{item.note}</span>}
            <time dateTime={item.savedAt}>{new Date(item.savedAt).toLocaleString(locale)}</time>
          </button>)}
        </div>}
    </aside>
    {incoming && <Modal title={t('Import saved versions?', 'Importă versiunile salvate?')} onClose={() => setIncoming(null)}>
      <p>{t('New versions', 'Versiuni noi')} · {incoming.length}</p>
      <p>{t('The newest imported version becomes current. Your existing versions remain available.', 'Ultima versiune nouă din copie devine curentă. Versiunile existente rămân disponibile.')}</p>
      <div className="actions end">
        <button onClick={() => setIncoming(null)}>{t('Cancel', 'Anulează')}</button>
        <button className="primary" onClick={save}>{t('Import', 'Importă')}</button>
      </div>
    </Modal>}
  </section>;
}
