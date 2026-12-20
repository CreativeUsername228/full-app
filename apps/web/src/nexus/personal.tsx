import { locale, t } from './i18n';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { isTauri, invoke } from '@tauri-apps/api/core';
import { Icon, Modal, type IconName } from '../ui';
import {
  displayDate, duration, inAgenda, localDay, monthGrid, parseDay, remaining, resetTimer, sortedTasks,
  titleCase, toggleTimer, webUrl, type Focus, type Note, type Task, type Favorite, type Notify,
} from './model';

type Items<T> = { items: T[]; update: (items: T[]) => void };
type AgendaProps = Items<Task> & { today: string; selected?: string; short?: boolean };
type NoteProps = Items<Note> & { short?: boolean };
type FavoritesProps = Items<Favorite> & { notify: Notify; short?: boolean };

export function ToolButton({ icon, label, onClick, disabled }: {
  icon: IconName; label: string; onClick: () => void; disabled?: boolean;
}) {
  return <button type="button" className="icon-btn" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
    <Icon name={icon} size={17} />
  </button>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="nx-empty">{children}</p>;
}

export function Remove({ label, onRemove }: { label: string; onRemove: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return <>
    <ToolButton icon="trash" label={t("Delete", "Șterge") + " " + label} onClick={() => setConfirm(true)} />
    {confirm && <Modal title={t("Confirm deletion", "Confirmă ștergerea")} onClose={() => setConfirm(false)}>
      <p>{t("Delete “", "Ștergi „")}{label}{t("” from NEXUS?", "” din NEXUS?")}</p>
      <div className="actions end">
        <button className="secondary" onClick={() => setConfirm(false)}>{t("Cancel", "Anulează")}</button>
        <button className="primary" onClick={() => { setConfirm(false); onRemove(); }}>{t("Delete", "Șterge")}</button>
      </div>
    </Modal>}
  </>;
}

export function Agenda({ items, update, today, selected, short }: AgendaProps) {
  const [filter, setFilter] = useState<'all' | 'open' | 'done'>('all');
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState<Task | null>(null);
  const visible = sortedTasks(items.filter(task => {
    if (selected) return task.day === selected;
    if (short) return inAgenda(task, today);
    return filter === 'all' || task.done === (filter === 'done');
  }));
  const completed = visible.filter(task => task.done).length;
  const set = (task: Task) => update(items.map(t => t.id === task.id ? task : t));

  function add(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    update([{ id: crypto.randomUUID(), title: title.trim(), day: selected || today, time: '', important: false, done: false }, ...items]);
    if (filter === 'done') setFilter('open');
    setTitle('');
  }
  return <div className="nx-agenda">
    {!short && !selected && <div className="nx-tabs">
      {(['all','open','done'] as const).map((key, i) =>
        <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{[t("All", "Toate"),'Active',t("Completed", "Finalizate")][i]}</button>)}
    </div>}
    <form className="nx-quick" onSubmit={add}>
      <input aria-label={t("New task", "Sarcină nouă")} value={title} onChange={event => setTitle(event.target.value)}
        placeholder={t("Add a task…", "Adaugă o sarcină…")} maxLength={200} required />
      <button disabled={!title.trim()} aria-label={t("Add task", "Adaugă sarcina")}><Icon name="add" /></button>
    </form>
    {!visible.length && <Empty>{short ? t("No tasks for today.", "Nicio sarcină pentru azi.") : t("No tasks here.", "Nu ai sarcini aici.")}</Empty>}
    <ul className={short ? 'nx-limited' : undefined}>
      {visible.map(task => <li key={task.id} className={'nx-task' + (task.done ? ' complete' : '')}>
        <input type="checkbox" aria-label={t("Complete", "Finalizare") + " " + task.title}
          checked={task.done} onChange={() => set({ ...task, done: !task.done })} />
        <button onClick={() => setEditing(task)} className="nx-task-title">
          {task.important && <Icon name="star" size={14} />}
          <span>{task.title}</span>
          <small className={!task.done && task.day < today ? 'overdue' : ''}>
            {selected || (short && task.day === today) ? '' : task.day === today ? t("Today", "Azi") : displayDate(parseDay(task.day), { day: 'numeric', month: 'short' })}
            {task.time && ' ' + task.time}
          </small>
          <Icon name="edit" size={14} />
        </button>
      </li>)}
    </ul>
    {!!visible.length && <p className="nx-caption">{completed} {t("of", "din")} {visible.length} {t("completed", "finalizate")}</p>}
    {editing && <Modal title={t("Edit task", "Editează sarcina")} onClose={() => setEditing(null)}>
      <form className="nx-stack" onSubmit={event => {
        event.preventDefault();
        if (editing.title.trim()) { set({ ...editing, title: editing.title.trim() }); setEditing(null); }
      }}>
        <label>{t("Task", "Sarcină")}<input required value={editing.title} maxLength={200} onChange={e => setEditing({ ...editing, title: e.target.value })} /></label>
        <div className="nx-pair">
          <label>{t("Date", "Data")}<input type="date" required min="0001-01-01" max="9999-12-31" value={editing.day} onChange={e => setEditing({ ...editing, day: e.target.value })} /></label>
          <label>{t("Time", "Ora")}<input type="time" value={editing.time} onChange={e => setEditing({ ...editing, time: e.target.value })} /></label>
        </div>
        <label className="nx-check"><input type="checkbox" checked={editing.important} onChange={e => setEditing({ ...editing, important: e.target.checked })} />{t("High priority", "Prioritate ridicată")}</label>
        <div className="row">
          <Remove label={editing.title || t("task", "sarcina")} onRemove={() => { update(items.filter(t => t.id !== editing.id)); setEditing(null); }} />
          <button className="primary" disabled={!editing.title.trim()}>{t("Save", "Salvează")}</button>
        </div>
      </form>
    </Modal>}
  </div>;
}

export function Calendar({ items, today, selected, select }: {
  items: Task[]; today: string; selected: string; select: (day: string) => void;
}) {
  const date = parseDay(selected);
  const year = date.getFullYear(), month = date.getMonth();
  const counts = new Map<string, number>();
  for (const item of items) if (!item.done) counts.set(item.day, (counts.get(item.day) ?? 0) + 1);
  return <div className="nx-calendar">
    <div className="row">
      <ToolButton label={t("Previous month", "Luna precedentă")} icon="left" onClick={() => select(localDay(new Date(year, month - 1, 1)))} />
      <button onClick={() => select(today)} title={t("Back to today", "Revino la azi")}>{titleCase(displayDate(date, { month: 'long', year: 'numeric' }))}</button>
      <ToolButton label={t("Next month", "Luna următoare")} icon="chevron" onClick={() => select(localDay(new Date(year, month + 1, 1)))} />
    </div>
    <div className="nx-days">
      {[t("Mo", "Lu"),t("Tu", "Ma"),t("We", "Mi"),t("Th", "Jo"),t("Fr", "Vi"),t("Sa", "Sâ"),t("Su", "Du")].map(day => <span key={day}>{day}</span>)}
      {monthGrid(year, month).map(item => {
        const day = localDay(item);
        const count = counts.get(day) ?? 0;
        return <button key={day} aria-pressed={day === selected} aria-current={day === today ? 'date' : undefined}
          aria-label={displayDate(item, { dateStyle: 'full' }) + (count ? t(", open tasks", ", sarcini active") + " " + count : '')}
          className={item.getMonth() === month ? '' : 'outside'} onClick={() => select(day)}>
          {item.getDate()}{count > 0 && <i />}
        </button>;
      })}
    </div>
  </div>;
}

export function Notes({ items, update, short }: NoteProps) {
  const [active, setActive] = useState('');
  const [search, setSearch] = useState('');
  const match = search.trim().toLocaleLowerCase(locale);
  const visible = items.filter(note => (note.title + ' ' + note.body).toLocaleLowerCase(locale).includes(match))
    .sort((a,b) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated);
  const note = items.find(item => item.id === active);
  function create() {
    const id = crypto.randomUUID();
    update([{ id, title: '', body: '', pinned: false, updated: Date.now() }, ...items]);
    setSearch('');
    setActive(id);
  }
  function save(change: Partial<Note>) {
    update(items.map(item => item.id === active ? { ...item, ...change, updated: Date.now() } : item));
  }
  function close() {
    if (note && !note.title.trim() && !note.body.trim()) update(items.filter(item => item.id !== active));
    setActive('');
  }
  return <>
    <div className="nx-note-bar">
      <input type="search" aria-label={t("Search notes", "Caută în notițe")} placeholder={t("Search notes", "Caută în notițe")} value={search} onChange={e => setSearch(e.target.value)} />
      <button className="secondary" onClick={create}><Icon name="add" />{t("Note", "Notiță")}</button>
    </div>
    {!visible.length && <Empty>{search ? t("No results.", "Niciun rezultat.") : t("Add a note and pin ideas you want to keep at the top.", "Adaugă prima notiță. Poți fixa ideile importante.")}</Empty>}
    <div className={'nx-notes' + (short ? ' nx-limited' : '')}>
      {visible.map(n => <button key={n.id} onClick={() => setActive(n.id)}>
        <strong>{n.pinned && <Icon name="pin" size={14} />}{n.title || t("Untitled", "Fără titlu")}</strong>
        <span>{n.body || t("Empty note", "Notiță goală")}</span>
        <small>{new Date(n.updated).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</small>
      </button>)}
    </div>
    {note && <Modal title={t("Note", "Notiță")} onClose={close}>
      <div className="nx-stack">
        <label>{t("Title", "Titlu")}<input maxLength={120} value={note.title} onChange={e => save({ title: e.target.value })} /></label>
        <label>{t("Content", "Conținut")}<textarea value={note.body} maxLength={40000} onChange={e => save({ body: e.target.value })} /></label>
        <label className="nx-check"><input type="checkbox" checked={note.pinned} onChange={e => save({ pinned: e.target.checked })} />{t("Pin to top", "Fixează sus")}</label>
        <div className="row">
          <Remove label={note.title || t("note", "notița")} onRemove={() => { update(items.filter(n => n.id !== note.id)); setActive(''); }} />
          <button className="primary" onClick={close}>{t("Done", "Gata")}</button>
        </div>
      </div>
    </Modal>}
  </>;
}

export function Favorites({ items, update, notify, short }: FavoritesProps) {
  const [editing, setEditing] = useState<Favorite | null>(null);
  const [error, setError] = useState('');
  function edit(item: Favorite) { setError(''); setEditing(item); }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const url = webUrl(editing.url);
    if (!url) { setError(t("Enter a valid web address without sign-in details.", "Introdu o adresă web validă, fără date de autentificare.")); return; }
    const item = { ...editing, url, name: editing.name.trim() || new URL(url).hostname };
    update([item, ...items.filter(f => f.id !== item.id)]);
    setEditing(null);
  }
  function visit(item: Favorite) {
    const url = webUrl(item.url);
    if (!url) return notify(t("Invalid web address.", "Adresa nu este validă."), true);
    if (isTauri()) void invoke('visit', { url }).catch(() => notify(t("Could not open your browser.", "Nu am putut deschide browserul."), true));
    else window.open(url, '_blank', 'noopener,noreferrer');
  }
  return <div className="nx-favorites">
    <div className={short ? 'nx-limited' : ''}>
      {items.map(item => <div className="row" key={item.id}>
        <button className="nx-url" title={item.url} onClick={() => visit(item)}>
          <Icon name="globe" size={17} /><strong>{item.name}</strong><Icon name="share" size={14} />
        </button>
        <ToolButton icon="edit" label={t("Edit", "Editează") + " " + item.name} onClick={() => edit(item)} />
      </div>)}
    </div>
    {!items.length && <div className="nx-empty-links">
      <Icon name="globe" size={30} />
      <p>{t("Save sites you use every day.", "Adaugă site-urile pe care le deschizi zilnic.")}</p>
    </div>}
    <button className="secondary" onClick={() => edit({ id: crypto.randomUUID(), name: '', url: '' })}><Icon name="add" />{t("Add link", "Adaugă link")}</button>
    {editing && <Modal title={t("Favorite link", "Link favorit")} onClose={() => setEditing(null)}>
      <form className="nx-stack" onSubmit={submit}>
        <label>{t("Web address", "Adresă web")}<input maxLength={2000} required value={editing.url} placeholder={t("example.com", "exemplu.ro")} onChange={e => setEditing({ ...editing, url: e.target.value })} /></label>
        <label>{t("Name", "Nume")}<input maxLength={80} value={editing.name} placeholder={t("Optional", "Opțional")} onChange={e => setEditing({ ...editing, name: e.target.value })} /></label>
        {error && <p role="alert">{error}</p>}
        <div className="actions end">
          {items.some(f => f.id === editing.id) && <Remove label={editing.name || t("link", "linkul")} onRemove={() => {
            update(items.filter(f => f.id !== editing.id)); setEditing(null);
          }} />}
          <button className="primary">{t("Save", "Salvează")}</button>
        </div>
      </form>
    </Modal>}
  </div>;
}

export function Timer({ focus, set }: { focus: Focus; set: (value: Focus) => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!focus.end) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [focus.end]);
  const left = remaining(focus, now);
  const running = focus.end !== null && left > 0;
  return <div className="nx-timer">
    <div className="nx-tabs">{[25, 50, 5].map(m =>
      <button key={m} aria-pressed={focus.minutes === m} disabled={running} onClick={() => set(resetTimer(m))}>
        {m === 5 ? t("Break", "Pauză") : 'Focus'} {m}′
      </button>)}</div>
    <strong role="timer" aria-label={t("Time remaining", "Timp rămas")}>{duration(left)}</strong>
    <div className="actions">
      <button className="primary" onClick={() => set(toggleTimer(focus, Date.now()))}>
        <Icon name={running ? 'pause' : 'play'} size={16} />{running ? t("Pause", "Pauză") : left === 0 ? t("Restart", "Reîncepe") : left < focus.minutes * 60 ? t("Resume", "Continuă") : t("Start", "Pornește")}
      </button>
      <ToolButton label={t("Reset timer", "Resetează cronometrul")} icon="repeat" onClick={() => set(resetTimer(focus.minutes))} />
    </div>
  </div>;
}
