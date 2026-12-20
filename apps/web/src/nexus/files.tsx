import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Icon, Modal } from '../ui';
import { bytes, ruleMap, type Notify } from './model';
import { Empty, ToolButton } from './personal';
import { useStored } from './storage';

const operations = {
  sort: 'Organizează', rename: 'Redenumește', duplicates: 'Duplicate', size: 'Fișiere mari',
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
  const [status, setStatus] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [query, setQuery] = useState('');
  const readOnly = mode === 'duplicates' || mode === 'size';

  useEffect(() => {
    invoke<Undo>('undo_info').then(setUndo).catch(() => notify('Organizatorul este ocupat. Încearcă din nou.', true));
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
    const options = { prefix: prefix.trim(), rules: mode === 'sort' ? ruleMap(rules) : {} };
    const result = await invoke<Plan>('scan_files', { mode, source, options });
    setPlan(result);
  }

  async function apply() {
    const result = confirm === 'undo' ? await invoke<Outcome>('undo_files') :
      await invoke<Outcome>('apply_files', { id: plan?.id, indices: [...selected] });
    reset();
    setStatus((confirm === 'undo' ? 'Restaurate' : 'Procesate') + ' · ' + result.completed +
      (result.skipped ? ' · ' + result.skipped + ' omise din cauza modificărilor, permisiunilor sau conflictelor de nume.' : ''));
    setUndo(await invoke<Undo>('undo_info'));
  }

  const shown = plan?.entries.map((item, index) => ({ item, index }))
    .filter(({ item }) => item.name.toLocaleLowerCase('ro').includes(query.toLocaleLowerCase('ro'))) ?? [];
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
    <section className="nx-panel nx-stack">
      <h2><Icon name="folder" />Dosar de lucru</h2>
      <fieldset className="nx-stack" disabled={busy}>
        <div className="nx-source">
          <label>Locație<select value={source} onChange={e => { reset(); setSource(e.target.value); }}>
            <option value="downloads">Descărcări</option><option value="desktop">Desktop</option>
            {chosen && <option value="chosen">{chosen}</option>}
          </select></label>
          <button className="secondary" onClick={() => perform(choose)}><Icon name="folder" />Alege dosarul</button>
        </div>
        {mode === 'sort' && <details>
          <summary>Reguli personalizate pentru extensii</summary>
          <label>O regulă pe rând<textarea placeholder={'pdf, docx = Facultate\npsd, fig = Design'} value={rules}
            onChange={e => { reset(); setRules(e.target.value); }} /></label>
          <p>Regulile sunt păstrate local și au prioritate asupra categoriilor automate.</p>
        </details>}
        {mode === 'rename' && <label>Prefix<input maxLength={60} value={prefix} placeholder="Vacanță" onChange={e => { reset(); setPrefix(e.target.value); }} /></label>}
        <p>{mode === 'sort' ? 'Fișierele vor fi grupate pe tipuri în subdosare. Vezi destinațiile înainte de mutare.' :
          mode === 'rename' ? 'Numerotare în ordine alfabetică. Extensiile originale se păstrează.' :
          mode === 'duplicates' ? 'Se compară fișierele de aceeași mărime prin SHA-256. Se citesc cel mult 2 GB. Niciun fișier nu este șters.' :
          'Vezi fișierele în ordine descrescătoare după mărime și localizează-le în Explorer.'}</p>
        <div className="row nx-wrap">
          <button className="primary" disabled={mode === 'rename' && !prefix.trim()} onClick={() => perform(scan)}>
            <Icon name="search" />{busy ? 'Se procesează…' : readOnly ? 'Scanează dosarul' : 'Previzualizează'}
          </button>
          <small>Un singur nivel · maximum 5 000 de fișiere</small>
        </div>
      </fieldset>
    </section>
    {status && <p className="nx-panel" role="status">{status}</p>}
    {undo && undo.count > 0 && <div className="nx-panel row nx-wrap">
      <div><h3>Ultima operație · {undo.count} fișiere</h3><p>{undo.folder}</p></div>
      <button className="secondary" disabled={busy} onClick={() => setConfirm('undo')}><Icon name="history" />Anulează operația</button>
    </div>}
    {plan && <section className="nx-panel nx-stack">
      <div><h2>{readOnly ? 'Rezultate' : 'Previzualizare'}</h2><p>{plan.directory}</p></div>
      <p>{plan.total} fișiere eligibile · {plan.skipped} elemente omise {mode === 'duplicates' && ' · ' + groups.size + ' grupuri de duplicate'}</p>
      {!plan.entries.length ? <Empty>{mode === 'duplicates' ? 'Nu am găsit duplicate printre fișierele comparate.' : 'Nu am găsit fișiere eligibile.'}</Empty> : <>
        <input type="search" aria-label="Filtrează fișiere" value={query} placeholder="Filtrează după nume" onChange={e => { setQuery(e.target.value); setLimit(pageSize); }} />
        <p>{shown.length} rezultate · {bytes(visibleSize)}{selected.size > 0 && ' · ' + bytes(affected) + ' selectați'}</p>
        {hiddenSelection > 0 && <div className="row nx-wrap">
          <span className="warning">{hiddenSelection} fișiere selectate sunt ascunse de filtru.</span>
          <button className="secondary" onClick={() => setQuery('')}>Arată toate fișierele</button>
        </div>}
        {!readOnly && <div className="row nx-wrap">
          <label className="nx-check"><input type="checkbox" checked={all} disabled={!eligible.length || busy}
            onChange={() => {
              const next = new Set(selected);
              for (const { index } of eligible) { if (all) next.delete(index); else next.add(index); }
              setSelected(next);
            }} />Selectează rezultatele ({eligible.length})</label>
          <button className="primary" disabled={!selected.size || busy} onClick={() => setConfirm('apply')}>
            {mode === 'sort' ? 'Mută' : 'Redenumește'} ({selected.size})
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
              {item.target && <p className={item.blocked ? 'warning' : ''}>{item.blocked ? 'Destinație ocupată sau indisponibilă · ' : '→ '}{item.target}</p>}
              {item.duplicate !== null && <p>Grup {groups.get(item.duplicate)}</p>}
            </div>
            <small>{bytes(item.size)}</small>
            <ToolButton label={'Arată în Explorer ' + item.name} icon="folder" disabled={busy}
              onClick={() => invoke('locate_file', { id: plan.id, index }).catch(() => notify('Nu am găsit fișierul în Explorer.', true))} />
          </div>)}
          {!shown.length && <Empty>Niciun rezultat pentru acest filtru.</Empty>}
        </div>
        {shown.length > limit && <button className="secondary" onClick={() => setLimit(limit + pageSize)}>Arată mai multe</button>}
      </>}
    </section>}
    <p className="nx-caption">Fișierele ascunse, temporare, legăturile și subdosarele sunt omise. Poți anula ultimele 10 operații până la închiderea aplicației. Dosarele create rămân pe disc.</p>
    {confirm && <Modal title={confirm === 'undo' ? 'Restaurezi fișierele?' : 'Aplici schimbările?'} busy={busy} onClose={() => setConfirm(null)}>
      <p>{confirm === 'undo' ? undo?.folder + ' · ' + undo?.count + ' fișiere' : plan?.directory + ' · ' + selected.size + ' fișiere · ' + bytes(affected)}</p>
      {confirm === 'apply' && plan && <>
        {hiddenSelection > 0 && <p className="warning">Sunt incluse și {hiddenSelection} fișiere ascunse de filtru.</p>}
        <ul className="nx-confirm-files">{[...selected].map(index => <li key={index}>
          <span>{plan.entries[index].name}</span><strong> → {plan.entries[index].target}</strong>
        </li>)}</ul>
      </>}
      <p>Fișierele modificate și destinațiile ocupate vor fi sărite. Nu se suprascrie nimic.</p>
      <div className="actions end">
        <button className="secondary" disabled={busy} onClick={() => setConfirm(null)}>Anulează</button>
        <button className="primary" disabled={busy} onClick={() => perform(apply)}>
          {busy ? 'Se procesează…' : confirm === 'undo' ? 'Restaurează' : 'Confirmă'}
        </button>
      </div>
    </Modal>}
  </div>;
}
