import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Icon, Modal } from '../ui';
import { t } from './i18n';
import { type Notify } from './model';
import { capture, historyLimit, type Clip } from './control-model';
import { ToolButton } from './personal';

type Update = { sequence: number; text: string | null };

export function useClipboard(namespace: string) {
  const [owner, setOwner] = useState<string | null>(null);
  const [items, setItems] = useState<Clip[]>([]);
  const [failed, setFailed] = useState(false);
  const enabled = owner === namespace && isTauri();
  useEffect(() => {
    if (!enabled) {
      setOwner(null);
      setItems([]);
      setFailed(false);
      return;
    }
    // The first request establishes the current sequence without reading text.
    let previous: number | undefined;
    let alive = true, pending = false;
    async function poll() {
      if (pending) return;
      pending = true;
      try {
        const update = await invoke<Update>('clipboard_change', { previous });
        if (!alive) return;
        previous = update.sequence;
        setFailed(false);
        if (update.text) {
          const text = update.text;
          const id = crypto.randomUUID();
          setItems(current => capture(current, text, id));
        }
      } catch { if (alive) setFailed(true); }
      finally { pending = false; }
    }
    void poll();
    const handle = window.setInterval(poll, 800);
    return () => { alive = false; window.clearInterval(handle); };
  }, [enabled, namespace]);
  return {
    enabled, failed, items: enabled ? items : [],
    toggle: () => setOwner(enabled ? null : namespace),
    clear: () => setItems([]),
    remove: (id: string) => setItems(list => list.filter(item => item.id !== id)),
    pin: (id: string) => setItems(list => list.map(item => item.id === id ? { ...item, pinned: !item.pinned } : item)),
  };
}

export function Clipboard({ history, notify }: { history: ReturnType<typeof useClipboard>; notify: Notify }) {
  const [search, setSearch] = useState('');
  const [confirm, setConfirm] = useState<'clear' | 'stop' | null>(null);
  const query = search.trim().toLocaleLowerCase();
  const visible = history.items.filter(item => item.text.toLocaleLowerCase().includes(query))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); notify(t('Copied.', 'Copiat.')); }
    catch { notify(t('Clipboard unavailable.', 'Clipboard indisponibil.'), true); }
  }
  return <div className="nx-stack">
    <p>{t('Keep up to 20 copied text items in memory while NEXUS is open. Copies may include sensitive data. Stopping clears everything, including pins.',
      'Păstrează în memorie până la 20 de texte copiate cât timp NEXUS este deschis. Textele pot include date sensibile. Oprirea șterge și elementele fixate.')}</p>
    <div className="row nx-wrap">
      <button className="secondary" onClick={() => history.enabled && history.items.length ? setConfirm('stop') : history.toggle()}>
        {history.enabled ? t('Stop history', 'Oprește istoricul') : t('Start history', 'Pornește istoricul')}
      </button>
      {history.enabled && <>
        <small>{history.items.length} / {historyLimit}</small>
        <button disabled={!history.items.length} onClick={() => setConfirm('clear')}>{t('Clear all', 'Șterge tot')}</button>
      </>}
    </div>
    {history.enabled && <>
      <input type="search" aria-label={t('Search copies', 'Caută în copii')} value={search}
        placeholder={t('Search text, links or code', 'Caută text, linkuri sau cod')} onChange={event => setSearch(event.target.value)} />
      {history.failed && <p role="alert">{t('Clipboard busy, retrying…', 'Clipboard ocupat, reîncerc…')}</p>}
      {history.items.length === historyLimit && history.items.every(item => item.pinned) &&
        <p role="status">{t('Unpin an item to accept new copies.', 'Desprinde un element pentru a accepta copii noi.')}</p>}
      {!visible.length ? <p>{query ? t('No matches.', 'Niciun rezultat.') : t('Copy some text to begin.', 'Copiază un text pentru a începe.')}</p> :
        <ul className="nx-clips">{visible.map(item => <li key={item.id}>
          <button className="nx-clip" title={t('Copy', 'Copiază')} onClick={() => copy(item.text)}>
            <Icon name="copy" size={16}/><span>{item.text.slice(0, 300)}</span>
          </button>
          <button aria-pressed={item.pinned} className="icon-btn" onClick={() => history.pin(item.id)}
            aria-label={item.pinned ? t('Unpin', 'Desprinde') : t('Pin', 'Fixează')}><Icon name="pin" size={16}/></button>
          <ToolButton icon="close" label={t('Forget copy', 'Elimină copia')} onClick={() => history.remove(item.id)} />
        </li>)}</ul>}
    </>}
    {confirm && <Modal title={t('Clear clipboard history?', 'Ștergi istoricul clipboardului?')} onClose={() => setConfirm(null)}>
      <p>{t('Pinned items will be removed too. Your current Windows clipboard will stay unchanged.', 'Ștergerea include elementele fixate. Textul curent din clipboardul Windows rămâne neschimbat.')}</p>
      <button className="primary" onClick={() => {
        if (confirm === 'stop') history.toggle();
        history.clear(); setConfirm(null);
      }}>{confirm === 'stop' ? t('Stop and clear', 'Oprește și șterge') : t('Clear all', 'Șterge tot')}</button>
    </Modal>}
  </div>;
}
