import { locale, t } from './i18n';
export type Task = {
  id: string; title: string; day: string; time: string; important: boolean; done: boolean;
};
export type Note = { id: string; title: string; body: string; pinned: boolean; updated: number };
export type Favorite = { id: string; name: string; url: string };
export type Personal = { tasks: Task[]; notes: Note[]; favorites: Favorite[] };
export const emptyPersonal: Personal = { tasks: [], notes: [], favorites: [] };

export const widgets = {
  tasks: t("Today", "Agenda zilei"), focus: t("Focus", "Concentrare"), calendar: 'Calendar', favorites: t("Favorites", "Favorite"),
  notes: t("Notes", "Notițe"), computer: t("PC health", "Starea PC-ului"), actions: t("Quick controls", "Comenzi Windows"),
  latency: t('Server latency', 'Latență servere'),
};
export type Widget = keyof typeof widgets;
export type Tile = { key: Widget; hidden: boolean; wide: boolean };
export type Page = 'home' | 'tasks' | 'notes' | 'calendar' | 'favorites' | 'tools' | 'computer' | 'files' | 'modes' | 'settings';
export type Navigate = (key: Page) => void;
export type Notify = (message: string, error?: boolean) => void;

export function layout(desktop: boolean): Tile[] {
  const keys: Widget[] = desktop ? ['computer', 'tasks', 'focus', 'actions', 'calendar', 'latency', 'favorites', 'notes'] :
    ['tasks', 'focus', 'calendar', 'favorites', 'notes'];
  return keys.map(key => ({ key, wide: key === 'computer' || key === 'notes' || key === 'latency', hidden: false }));
}

export function restoreLayout(raw: unknown, desktop: boolean): Tile[] {
  const defaults = layout(desktop);
  if (!Array.isArray(raw)) throw new Error();
  const remaining = new Set(defaults.map(item => item.key));
  const saved: Tile[] = [];
  for (const tile of raw) {
    if (tile && typeof tile.hidden === 'boolean' && typeof tile.wide === 'boolean' && remaining.delete(tile.key)) {
      saved.push({ key: tile.key, hidden: tile.hidden, wide: tile.wide });
    }
  }
  return [...saved, ...defaults.filter(item => remaining.has(item.key))];
}

export function validHost(host: unknown): host is string {
  return typeof host === 'string' && host.length <= 253 &&
    host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
}

export function latencyStats(samples: (number | null)[]) {
  const received = samples.filter(ms => ms !== null);
  return {
    last: samples.at(-1), peak: Math.max(1, ...received),
    loss: samples.length ? Math.round(100 * (samples.length - received.length) / samples.length) : null,
    average: received.length ? Math.round(received.reduce((a, b) => a + b, 0) / received.length) : null,
  };
}

export function reorder<T>(list: T[], index: number, offset: number) {
  const next = list.slice();
  if (index < 0 || index >= list.length || index + offset < 0 || index + offset >= list.length) return list;
  next.splice(index + offset, 0, ...next.splice(index, 1));
  return next;
}

export const two = (n: number) => String(n).padStart(2, '0');
export const localDay = (date: Date) => [String(date.getFullYear()).padStart(4, '0'), two(date.getMonth() + 1), two(date.getDate())].join('-');
export const parseDay = (value: string) => new Date(value + 'T12:00:00');
export const displayDate = (date: Date, options: Intl.DateTimeFormatOptions) => date.toLocaleDateString(locale, options);
export const titleCase = (text: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
export function monthGrid(year: number, month: number) {
  const first = new Date(year, month, 1, 12);
  const start = 1 - (first.getDay() + 6) % 7;
  const length = Math.ceil((new Date(year, month + 1, 0).getDate() + 1 - start) / 7) * 7;
  return Array.from({ length }, (_, i) => new Date(year, month, start + i, 12));
}

export function inAgenda(item: Task, today: string) {
  return item.day === today || (!item.done && item.day < today);
}

export function sortedTasks(tasks: Task[]) {
  return [...tasks].sort((a, b) => Number(a.done) - Number(b.done) || a.day.localeCompare(b.day) ||
    Number(b.important) - Number(a.important) || (a.time || '24:00').localeCompare(b.time || '24:00'));
}

export function webUrl(value: string) {
  try {
    const input = value.trim();
    const url = new URL(/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(input) ? input : 'https://' + input);
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}

export type Focus = { minutes: number; seconds: number; end: number | null };
export function resetTimer(minutes = 25): Focus {
  return { minutes, seconds: minutes * 60, end: null };
}
export function remaining(focus: Focus, now: number) {
  return focus.end === null ? focus.seconds : Math.max(0, Math.ceil((focus.end - now) / 1000));
}
export function toggleTimer(focus: Focus, now: number): Focus {
  const seconds = remaining(focus, now);
  if (focus.end !== null && seconds) return { ...focus, seconds, end: null };
  return { ...focus, end: now + 1000 * (seconds || focus.minutes * 60) };
}
export const duration = (seconds: number) => two(Math.floor(seconds / 60)) + ':' + two(seconds % 60);

export function bytes(value: number) {
  if (value < 1024) return value + ' B';
  const unit = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)));
  return (value / 1024 ** unit).toLocaleString(locale, { maximumFractionDigits: 1 }) + ' ' + ['B','KB','MB','GB','TB'][unit];
}

export function ruleMap(input: string) {
  const rules: Record<string, string> = Object.create(null);
  for (const line of input.split('\n').map(value => value.trim()).filter(Boolean)) {
    const [extensions, folder, extra] = line.split('=').map(value => value.trim());
    if (extra !== undefined || !folder || !/^[\p{L}\p{N} _-]{1,64}$/u.test(folder)) throw new Error(t("Enter one rule per line, for example pdf,docx = Work.", "Scrie câte o regulă pe rând, de exemplu pdf,docx = Lucru."));
    for (const key of extensions.split(',')) {
      const ext = key.trim().replace(/^\./,'').toLowerCase();
      if (!/^[a-z0-9]{1,16}$/.test(ext) || rules[ext]) throw new Error(t("Enter valid extensions only once each.", "Folosește extensii valide, o singură dată fiecare."));
      rules[ext] = folder;
    }
  }
  return rules;
}
