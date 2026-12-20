import { localDay, parseDay, webUrl, type Favorite, type Note, type Personal, type Task } from './model';

export const limit = 4 * 1024 * 1024;
export function encodeBackup(data: Personal) {
  return JSON.stringify({ format: 'nexus.personal', version: 1, data }, null, 2);
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length > max) throw new Error();
  return value;
}

function flag(value: unknown) {
  if (typeof value !== 'boolean') throw new Error();
  return value;
}

function list<T>(input: unknown, parse: (id: string, row: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(input) || input.length > 10000) throw new Error();
  const used = new Set<string>();
  return input.map(entry => {
    const row = object(entry);
    const id = text(row.id, 36);
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) || used.has(id)) throw new Error();
    used.add(id);
    return parse(id, row);
  });
}

export function parsePersonal(input: unknown): Personal {
  const data = object(input);
  const tasks = list<Task>(data.tasks, (id, row) => {
    const day = text(row.day, 10);
    const time = text(row.time, 5);
    const title = text(row.title, 200);
    if (!title.trim() || !/^\d{4}-\d\d-\d\d$/.test(day) || localDay(parseDay(day)) !== day ||
        (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) throw new Error();
    return { id, title, time, day, important: flag(row.important), done: flag(row.done) };
  });
  const notes = list<Note>(data.notes, (id, row) => {
    const updated = row.updated;
    if (typeof updated !== 'number' || !Number.isFinite(new Date(updated).getTime())) throw new Error();
    return { id, title: text(row.title, 120), body: text(row.body, 40000), pinned: flag(row.pinned), updated };
  });
  const favorites = list<Favorite>(data.favorites, (id, row) => {
    const url = webUrl(text(row.url, 8192));
    if (!url) throw new Error();
    return { id, name: text(row.name, 256), url };
  });
  return { tasks, notes, favorites };
}

export function decodeBackup(source: string) {
  const parsed = object(JSON.parse(source));
  if (parsed.format !== 'nexus.personal' || parsed.version !== 1) throw new Error();
  return parsePersonal(parsed.data);
}

function missing<T extends { id: string }>(existing: T[], incoming: T[]) {
  const known = new Set(existing.map(item => item.id));
  return incoming.filter(item => !known.has(item.id));
}

export function additions(existing: Personal, incoming: Personal): Personal {
  return {
    tasks: missing(existing.tasks, incoming.tasks),
    notes: missing(existing.notes, incoming.notes),
    favorites: missing(existing.favorites, incoming.favorites),
  };
}

export function merge(existing: Personal, extra: Personal): Personal {
  return {
    tasks: [...extra.tasks, ...existing.tasks],
    notes: [...extra.notes, ...existing.notes],
    favorites: [...extra.favorites, ...existing.favorites],
  };
}
