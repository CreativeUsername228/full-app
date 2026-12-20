import type { Calibration, Profile } from './lib';

export type Snapshot = { id: string; savedAt: string; profile: Profile };
export const localKey = (userId: string, name: string) => `gear-vault:${userId}:${name}`;

export function readLocal<T>(userId: string, name: string, fallback: T): T {
  try {
    const stored = localStorage.getItem(localKey(userId, name));
    if (!stored) return fallback;
    const value = JSON.parse(stored);
    return value !== null && typeof value === typeof fallback && Array.isArray(value) === Array.isArray(fallback)
      ? value as T : fallback;
  } catch { return fallback; }
}

// Refuse to replace another tab's newer data or overwrite a malformed local vault.
export function replaceLocalList<T>(userId: string, name: string, expected: T[], next: T[]) {
  const storageKey = localKey(userId, name);
  if ((localStorage.getItem(storageKey) ?? '[]') !== JSON.stringify(expected)) throw new Error('stale');
  localStorage.setItem(storageKey, JSON.stringify(next));
}

export function writeCalibration(userId: string, profileId: string, value: Calibration): void {
  const entries = readLocal<Record<string, Calibration>>(userId, 'calibrations', {});
  localStorage.setItem(localKey(userId, 'calibrations'), JSON.stringify({ ...entries, [profileId]: value }));
}

export function saveSnapshot(userId: string, profile: Profile): Snapshot[] {
  const snapshots = readLocal<Snapshot[]>(userId, 'versions', []);
  const next = [{ id: crypto.randomUUID(), savedAt: new Date().toISOString(), profile }, ...snapshots];
  localStorage.setItem(localKey(userId, 'versions'), JSON.stringify(next));
  return next;
}
