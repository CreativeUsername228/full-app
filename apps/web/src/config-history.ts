import { localKey, replaceLocalList } from './local-data';

export type Config = { crosshair: string; autoexec: string };
export type ConfigVersion = Config & { id: string; savedAt: string; note: string };
export const emptyConfig: Config = { crosshair: '', autoexec: '' };
export const maxConfigBytes = 512 * 1024;
export const maxBackupBytes = 8 * 1024 * 1024;
const format = 'gcv-config-v1';
const storageName = (profile: string) => 'config:' + profile;
const bytes = (value: string) => new TextEncoder().encode(value).length;

export function sameConfig(a: Config, b: Config) {
  return a.crosshair === b.crosshair && a.autoexec === b.autoexec;
}

function validConfig(value: Config) {
  return typeof value.crosshair === 'string' && value.crosshair.length <= 2048 && !/[\r\n\0]/.test(value.crosshair)
    && typeof value.autoexec === 'string' && !value.autoexec.includes('\0') && bytes(value.autoexec) <= maxConfigBytes
    && !!(value.crosshair.trim() || value.autoexec.trim());
}

function parseVersions(value: unknown): ConfigVersion[] {
  if (!Array.isArray(value)) throw new Error('versions');
  const ids = new Set<string>();
  return value.map(item => {
    if (!item || !validConfig(item) || typeof item.id !== 'string' || !item.id || item.id.length > 64
      || ids.has(item.id) || typeof item.note !== 'string' || item.note.length > 120
      || typeof item.savedAt !== 'string' || !Number.isFinite(Date.parse(item.savedAt))) throw new Error('version');
    ids.add(item.id);
    const { id, savedAt, note, autoexec, crosshair } = item;
    return { id, savedAt, note, autoexec, crosshair };
  });
}

export function loadConfigs(owner: string, profile: string) {
  const raw = localStorage.getItem(localKey(owner, storageName(profile)));
  return raw === null ? [] : parseVersions(JSON.parse(raw));
}

export function removeConfigs(owner: string, profile: string) {
  localStorage.removeItem(localKey(owner, storageName(profile)));
}

export function backupConfigs(versions: ConfigVersion[]) {
  return JSON.stringify({ format, versions });
}

export function importConfigs(raw: string, versions: ConfigVersion[]) {
  if (bytes(raw) > maxBackupBytes) throw new Error('size');
  const data = JSON.parse(raw);
  if (data?.format !== format) throw new Error('format');
  const existing = new Map(versions.map(item => [item.id, item]));
  return parseVersions(data.versions).filter(item => {
    const saved = existing.get(item.id);
    if (saved && !sameConfig(saved, item)) throw new Error('conflict');
    return !saved;
  });
}

export function versionOf({ autoexec, crosshair }: Config, note: string): ConfigVersion {
  if (!validConfig({ autoexec, crosshair }) || note.length > 120) throw new Error('config');
  return { id: crypto.randomUUID(), savedAt: new Date().toISOString(), note: note.trim(), autoexec, crosshair };
}

export function prependConfigs(owner: string, profile: string, versions: ConfigVersion[], additions: ConfigVersion[]) {
  const next = [...additions, ...versions];
  if (bytes(backupConfigs(next)) > maxBackupBytes) throw new Error('size');
  replaceLocalList(owner, storageName(profile), versions, next);
  return next;
}
