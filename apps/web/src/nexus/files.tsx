import { language, locale, t } from './i18n';
import { useEffect, useEffectEvent, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { invoke } from '@tauri-apps/api/core';
import { Icon, Modal } from '../ui';
import { bytes, ruleMap, type Notify } from './model';
import { Empty, ToolButton } from './personal';
import { useStored } from './storage';

const operations = {
  sort: t("Sort", "Organizează"), rename: t("Rename", "Redenumește"), duplicates: t("Duplicates", "Duplicate"), size: t("Large files", "Fișiere mari"),
};
type Mode = keyof typeof operations;
type Entry = { name: string; size: number; target: string | null; duplicate: number | null; blocked: boolean };
type Plan = { directory: string; id: number; skipped: number; entries: Entry[]; total: number };
type Outcome = { completed: number; skipped: number };
type Undo = { count: number; folder: string };
const pageSize = 80;

export function Files({ notify, namespace }: { notify: Notify; namespace: string }) {
  const [mode, setMode] = useState<Mode>('sort');
  const [source, setSource] = useState('downloads');
  const [chosen, setChosen] = useState('');
  const [prefix, setPrefix] = useState('');
  const [rules, setRules] = useStored(namespace + 'rules', '', notify);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [undo, setUndo] = useState<Undo | null>(null);
  const [confirm, setConfirm] = useState<'apply' | 'undo' | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [query, setQuery] = useState('');
  const readOnly = mode === 'duplicates' || mode === 'size';

  const drop = useEffectEvent(() => {
    if (busy || confirm || mode !== 'sort' || document.querySelector('.nx[hidden]')) return;
    void perform(async () => {
      reset();
      const options = { prefix: '', rules: ruleMap(rules), english: language === 'en' };
      const preview = await invoke<Plan>('preview_drop', { options });
      setPlan(preview);
      setSelected(new Set(preview.entries.flatMap((file, i) => file.blocked ? [] : [i])));
      requestAnimationFrame(() => document.getElementById('file-preview')?.scrollIntoView({ block: 'nearest' }));
    });
  });

  useEffect(() => {
    if (mode !== 'sort') return;
    let active = true;
    const stop = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (!active) return;
      setDragging(payload.type === 'enter' || payload.type === 'over');
      if (payload.type === 'drop') drop();
    }).catch(() => {
      if (active) notify(t('File drops unavailable. Choose a folder instead.', 'Tragerea fișierelor nu este disponibilă. Alege un dosar.'), true);
    });
    return () => { active = false; void stop.then(dispose => dispose?.()); };
  }, [mode, notify]);

  useEffect(() => {
    invoke<Undo>('undo_info').then(setUndo).catch(() => notify(t("Organizer busy. Try again.", "Organizatorul este ocupat. Încearcă din nou."), true));
  }, [notify]);

  function reset() {
    setPlan(null);
    setStatus('');
    setQuery('');
    setLimit(pageSize);
    setSelected(new Set());
  }

  async function perform(operation: () => Promise<void>) {
    setBusy(true);
    try { await operation(); }
    catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
    finally { setBusy(false); setConfirm(null); }
  }

  async function choose() {
    const path = await invoke<string | null>('choose_directory');
    if (path) { reset(); setSource('chosen'); setChosen(path); }
  }

  async function scan() {
    reset();
    const options = { prefix: prefix.trim(), rules: mode === 'sort' ? ruleMap(rules) : {}, english: language === 'en' };
    const result = await invoke<Plan>('scan_files', { mode, source, options });
    setPlan(result);
  }

  async function apply() {
    const result = confirm === 'undo' ? await invoke<Outcome>('undo_files') :
      await invoke<Outcome>('apply_files', { id: plan?.id, indices: [...selected] });
    reset();
    setStatus((confirm === 'undo' ? t("Restored", "Restaurate") : t("Processed", "Procesate")) + ' · ' + result.completed +
      (result.skipped ? ' · ' + result.skipped + " " + t("skipped due to changes, permissions or conflicts.", "omise din cauza modificărilor, permisiunilor sau conflictelor de nume.") : ''));
    setUndo(await invoke<Undo>('undo_info'));
  }

  const shown = plan?.entries.map((item, index) => ({ item, index }))
    .filter(({ item }) => item.name.toLocaleLowerCase(locale).includes(query.toLocaleLowerCase(locale))) ?? [];
  const eligible = shown.filter(({ item }) => item.target && !item.blocked);
  const all = eligible.length > 0 && eligible.every(({ index }) => selected.has(index));
  const affected = plan ? [...selected].reduce((sum, i) => sum + plan.entries[i].size, 0) : 0;
  const hiddenSelection = selected.size - shown.filter(({ index }) => selected.has(index)).length;
  const visibleSize = shown.reduce((sum, { item }) => sum + item.size, 0);
  const groups = new Map<number, number>();
  if (plan && mode === 'duplicates') for (const item of plan.entries) {
    if (item.duplicate !== null && !groups.has(item.duplicate)) groups.set(item.duplicate, groups.size + 1);
  }

  return <div className="nx-stack">
    <div className="nx-tabs nx-wrap">
      {(Object.keys(operations) as Mode[]).map(id => <button key={id} disabled={busy} aria-pressed={id === mode}
        onClick={() => { reset(); setMode(id); }}>{operations[id]}</button>)}
    </div>
    {mode === 'sort' && <div className={'nx-drop' + (dragging ? ' active' : '')}>
      <Icon name="import" size={26}/>
      <div><h2>{t('Drop files to sort', 'Trage fișiere pentru sortare')}</h2>
      <p>{t('Use files from one folder. Review suggested moves below before confirming.', 'Folosește fișiere dintr-un singur dosar. Verifică mutările propuse înainte de confirmare.')}</p></div>
    </div>}
    <section className="nx-panel nx-stack">
      <h2><Icon name="folder" />{t("Working folder", "Dosar de lucru")}</h2>
      <fieldset className="nx-stack" disabled={busy}>
        <div className="nx-source">
          <label>{t("Location", "Locație")}<select value={source} onChange={e => { reset(); setSource(e.target.value); }}>
            <option value="downloads">{t("Downloads", "Descărcări")}</option><option value="desktop">Desktop</option>
            {chosen && <option value="chosen">{chosen}</option>}
          </select></label>
          <button className="secondary" onClick={() => perform(choose)}><Icon name="folder" />{t("Choose folder", "Alege dosarul")}</button>
        </div>
        {mode === 'sort' && <details>
          <summary>{t("Custom file extension rules", "Reguli personalizate pentru extensii")}</summary>
          <label>{t("One rule per line", "O regulă pe rând")}<textarea placeholder={t('pdf, docx = School', 'pdf, docx = Facultate') + '\npsd, fig = Design'} value={rules}
            onChange={e => { reset(); setRules(e.target.value); }} /></label>
          <p>{t("Rules are saved locally and override default categories.", "Regulile sunt păstrate local și au prioritate asupra categoriilor automate.")}</p>
        </details>}
        {mode === 'rename' && <label>Prefix<input maxLength={60} value={prefix} placeholder={t("Vacation", "Vacanță")} onChange={e => { reset(); setPrefix(e.target.value); }} /></label>}
        <p>{mode === 'sort' ? t("Preview destinations before moving files into subfolders by type.", "Fișierele vor fi grupate pe tipuri în subdosare. Vezi destinațiile înainte de mutare.") :
          mode === 'rename' ? t("Numbers files in alphabetical order and keeps original extensions.", "Numerotare în ordine alfabetică. Extensiile originale se păstrează.") :
          mode === 'duplicates' ? t("Compares equal-sized files using SHA-256. Reads up to 2 GB and leaves all files in place.", "Se compară fișierele de aceeași mărime prin SHA-256. Se citesc cel mult 2 GB. Niciun fișier nu este șters.") :
          t("Find the largest files first and locate them in Explorer.", "Vezi fișierele în ordine descrescătoare după mărime și localizează-le în Explorer.")}</p>
        <div className="row nx-wrap">
          <button className="primary" disabled={mode === 'rename' && !prefix.trim()} onClick={() => perform(scan)}>
            <Icon name="search" />{busy ? t("Working…", "Se procesează…") : readOnly ? t("Scan folder", "Scanează dosarul") : t("Preview", "Previzualizează")}
          </button>
          <small>{t("One level · up to 5,000 files", "Un singur nivel · maximum 5 000 de fișiere")}</small>
        </div>
      </fieldset>
    </section>
    {status && <p className="nx-panel" role="status">{status}</p>}
    {undo && undo.count > 0 && <div className="nx-panel row nx-wrap">
      <div><h3>{t("Last operation ·", "Ultima operație ·")} {undo.count} {t("files", "fișiere")}</h3><p>{undo.folder}</p></div>
      <button className="secondary" disabled={busy} onClick={() => setConfirm('undo')}><Icon name="history" />{t("Undo operation", "Anulează operația")}</button>
    </div>}
    {plan && <section id="file-preview" className="nx-panel nx-stack">
      <div><h2>{readOnly ? t("Results", "Rezultate") : t("Preview", "Previzualizare")}</h2><p>{plan.directory}</p></div>
      <p>{plan.total} {t("eligible files ·", "fișiere eligibile ·")} {plan.skipped} {t("items skipped", "elemente omise")} {mode === 'duplicates' && ' · ' + groups.size + " " + t("duplicate groups", "grupuri de duplicate")}</p>
      {!plan.entries.length ? <Empty>{mode === 'duplicates' ? t("No duplicates found among compared files.", "Nu am găsit duplicate printre fișierele comparate.") : t("No eligible files found.", "Nu am găsit fișiere eligibile.")}</Empty> : <>
        <input type="search" aria-label={t("Filter files", "Filtrează fișiere")} value={query} placeholder={t("Filter by name", "Filtrează după nume")} onChange={e => { setQuery(e.target.value); setLimit(pageSize); }} />
        <p>{shown.length} {t("results ·", "rezultate ·")} {bytes(visibleSize)}{selected.size > 0 && ' · ' + bytes(affected) + " " + t("selected", "selectați")}</p>
        {hiddenSelection > 0 && <div className="row nx-wrap">
          <span className="warning">{hiddenSelection} {t("selected files are hidden by this filter.", "fișiere selectate sunt ascunse de filtru.")}</span>
          <button className="secondary" onClick={() => setQuery('')}>{t("Show all files", "Arată toate fișierele")}</button>
        </div>}
        {!readOnly && <div className="row nx-wrap">
          <label className="nx-check"><input type="checkbox" checked={all} disabled={!eligible.length || busy}
            onChange={() => {
              const next = new Set(selected);
              for (const { index } of eligible) { if (all) next.delete(index); else next.add(index); }
              setSelected(next);
            }} />{t("Select results (", "Selectează rezultatele (")}{eligible.length})</label>
          <button className="primary" disabled={!selected.size || busy} onClick={() => setConfirm('apply')}>
            {mode === 'sort' ? t("Move", "Mută") : t("Rename", "Redenumește")} ({selected.size})
          </button>
        </div>}
        <div className="nx-file-list">
          {shown.slice(0, limit).map(({ item, index }) => <div className="nx-file" key={index}>
            {!readOnly && <input type="checkbox" aria-label={item.name} checked={selected.has(index)}
              disabled={busy || item.blocked} onChange={() => {
                const next = new Set(selected);
                if (next.has(index)) next.delete(index); else next.add(index);
                setSelected(next);
              }} />}
            <div><strong>{item.name}</strong>
              {item.target && <p className={item.blocked ? 'warning' : ''}>{item.blocked ? t("Destination taken or unavailable ·", "Destinație ocupată sau indisponibilă ·") + " " : '→ '}{item.target}</p>}
              {item.duplicate !== null && <p>{t("Group", "Grup")} {groups.get(item.duplicate)}</p>}
            </div>
            <small>{bytes(item.size)}</small>
            <ToolButton label={t("Show in Explorer", "Arată în Explorer") + " " + item.name} icon="folder" disabled={busy}
              onClick={() => invoke('locate_file', { id: plan.id, index }).catch(() => notify(t("Could not find this file in Explorer.", "Nu am găsit fișierul în Explorer."), true))} />
          </div>)}
          {!shown.length && <Empty>{t("No matches for this filter.", "Niciun rezultat pentru acest filtru.")}</Empty>}
        </div>
        {shown.length > limit && <button className="secondary" onClick={() => setLimit(limit + pageSize)}>{t("Show more", "Arată mai multe")}</button>}
      </>}
    </section>}
    <p className="nx-caption">{t("Hidden and temporary files, links and subfolders are skipped. Undo up to 10 operations before closing the app. Created folders remain on disk.", "Fișierele ascunse, temporare, legăturile și subdosarele sunt omise. Poți anula ultimele 10 operații până la închiderea aplicației. Dosarele create rămân pe disc.")}</p>
    {confirm && <Modal title={confirm === 'undo' ? t("Restore files?", "Restaurezi fișierele?") : t("Apply changes?", "Aplici schimbările?")} busy={busy} onClose={() => setConfirm(null)}>
      <p>{confirm === 'undo' ? undo?.folder + ' · ' + undo?.count + " " + t("files", "fișiere") : plan?.directory + ' · ' + selected.size + " " + t("files ·", "fișiere ·") + " " + bytes(affected)}</p>
      {confirm === 'apply' && plan && <>
        {hiddenSelection > 0 && <p className="warning">{t("Includes", "Sunt incluse și")} {hiddenSelection} {t("files hidden by this filter.", "fișiere ascunse de filtru.")}</p>}
        <ul className="nx-confirm-files">{[...selected].map(index => <li key={index}>
          <span>{plan.entries[index].name}</span><strong> → {plan.entries[index].target}</strong>
        </li>)}</ul>
      </>}
      <p>{t("Changed files and occupied destinations will be skipped. No files will be overwritten.", "Fișierele modificate și destinațiile ocupate vor fi sărite. Nu se suprascrie nimic.")}</p>
      <div className="actions end">
        <button className="secondary" disabled={busy} onClick={() => setConfirm(null)}>{t("Cancel", "Anulează")}</button>
        <button className="primary" disabled={busy} onClick={() => perform(apply)}>
          {busy ? t("Working…", "Se procesează…") : confirm === 'undo' ? t("Restore", "Restaurează") : t("Confirm", "Confirmă")}
        </button>
      </div>
    </Modal>}
  </div>;
}
