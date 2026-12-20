import { useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Icon, Modal, type IconName } from '../ui';
import { language, t } from './i18n';
import { type Notify } from './model';
import { useStored } from './storage';

const desktop = isTauri();
export function usePalette(notify: Notify) {
  const [open, setOpen] = useState(false);
  const [global, saveGlobal] = useStored('nexus:alt-space', false, notify);
  useEffect(() => {
    function show() {
      if (!document.querySelector('dialog[open]')) setOpen(true);
    }
    function key(event: KeyboardEvent) {
      if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        show();
      }
    }
    document.addEventListener('keydown', key);
    const unlisten = desktop && listen('open-palette', show).catch(() => undefined);
    if (desktop) void invoke('tray_language', { english: language === 'en' }).catch(() => {});
    return () => {
      document.removeEventListener('keydown', key);
      if (unlisten) void unlisten.then(stop => stop?.());
    };
  }, []);
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    invoke('palette_shortcut', { enabled: global }).catch(() => {
      if (!active) return;
      if (global) saveGlobal(false);
      notify(t('Windows could not change the global shortcut. Ctrl+K works in NEXUS.', 'Windows nu a putut schimba scurtătura globală. Ctrl+K funcționează în NEXUS.'), true);
    });
    return () => { active = false; };
  }, [global, notify, saveGlobal]);
  return { open, setOpen, global, saveGlobal };
}

export type Command = { title: string; icon: IconName; run: () => unknown; detail?: string };
type Plan = { name: string; id: string; active: boolean };
type Props = { commands: Command[]; saveNote: (text: string) => void; close: () => void; notify: Notify };
const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export function Palette({ commands, saveNote, close, notify }: Props) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [plans, setPlans] = useState<Plan[]>([]);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => search.current?.focus());
    if (desktop) void invoke<Plan[]>('power_plans').then(setPlans).catch(() => setPlans([]));
    return () => cancelAnimationFrame(id);
  }, []);
  const all = [...commands];
  if (desktop) {
    for (const muted of [true, false]) {
      all.push({
        title: muted ? t('Mute sound', 'Oprește sunetul') : t('Unmute sound', 'Activează sunetul'),
        icon: muted ? 'mute' : 'volume', run: () => invoke('set_audio', { muted }),
      }, {
        title: muted ? t('Mute microphone', 'Oprește microfonul') : t('Unmute microphone', 'Activează microfonul'),
        icon: muted ? 'mute' : 'volume', run: () => invoke('microphone', { muted }),
      });
    }
    for (const plan of plans.filter(p => !p.active)) {
      all.push({ title: plan.name, detail: t('Power plan', 'Plan de alimentare'), icon: 'sliders',
        run: async () => {
          await invoke('switch_power', { id: plan.id });
          window.dispatchEvent(new Event('focus'));
        } });
    }
  }
  const text = query.trim();
  const tokens = normalize(text).split(/\s+/);
  const matches = all.filter(item => tokens.every(token => normalize(item.title + ' ' + (item.detail || '')).includes(token)));
  if (text) {
    const body = text.replace(/^(note|notiță|notita)\s+/i, '');
    if (body !== text) matches.unshift({ title: t('Save note', 'Salvează notița') + ' · ' + body, icon: 'note', run: () => saveNote(body) });
    const level = /^(?:volume|volum|vol)\s+(\d{1,3})%?$/i.exec(text);
    if (desktop && level && Number(level[1]) <= 100) matches.unshift({
      title: t('Set volume to ', 'Setează volumul la ') + Number(level[1]) + '%', icon: 'volume',
      run: () => invoke('set_audio', { volume: Number(level[1]) }),
    });
  }
  const selected = Math.min(index, matches.length - 1);
  useEffect(() => {
    list.current?.children[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  async function execute(item: Command) {
    close();
    try {
      const result = item.run();
      if (result instanceof Promise) {
        await result;
        notify(item.title + ' ✓');
      }
    } catch { notify(t('Command unavailable', 'Comandă indisponibilă') + ' · ' + item.title, true); }
  }
  const label = t('Search commands', 'Caută comenzi');
  return <Modal title={label} onClose={close}>
    <div className="nx-palette">
      <label><Icon name="search" />
        <input role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded aria-controls="nx-results"
          aria-activedescendant={matches.length ? 'command-' + selected : undefined} ref={search} maxLength={4000} value={query}
          placeholder={desktop ? t('Scene, app, volume 25, note…', 'Scenă, aplicație, volum 25, notiță…') : t('Page, favorite or quick note…', 'Pagină, favorit sau notiță…')}
          onChange={e => { setQuery(e.target.value); setIndex(0); }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || !matches.length) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((selected + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              void execute(matches[selected]);
            }
          }} />
      </label>
      <div role="listbox" id="nx-results" aria-label={label} ref={list}>
        {matches.map((item, i) => <button role="option" type="button" tabIndex={-1} aria-selected={selected === i}
          key={i} id={'command-' + i} onClick={() => void execute(item)}>
          <Icon name={item.icon} /><span>{item.title}</span>{item.detail && <small>{item.detail}</small>}
          {selected === i && <kbd>↵</kbd>}
        </button>)}
      </div>
      {!matches.length && <p role="status">{t('No matches.', 'Niciun rezultat.')}</p>}
      <small>{t('Type “note ” followed by your text to save a note.', 'Scrie „notiță ” urmat de text pentru a salva o notiță.')}</small>
      <small>↑ ↓ {t('Navigate', 'Navigare')}　 ↵ {t('Run', 'Execută')}　 Esc {t('Close', 'Închide')}</small>
    </div>
  </Modal>;
}
