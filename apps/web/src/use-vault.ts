import { useEffect, useState } from 'react';
import { cacheKey, supabase, type Calibration, type DriverLog, type Profile } from './lib';
import { readLocal, saveSnapshot, writeCalibration, type Snapshot } from './local-data';
import { sampleProfiles } from './profiles';

function cachedProfiles(userId: string) {
  try {
    const value = JSON.parse(localStorage.getItem(cacheKey(userId)) ?? '[]');
    if (Array.isArray(value)) return value.filter(item => item?.user_id === userId) as Profile[];
  } catch { /* A bad cache must not prevent loading from the server. */ }
  return [];
}

export function useVault(userId?: string) {
  const [profiles, setProfiles] = useState(() => userId ? cachedProfiles(userId) : sampleProfiles());
  const [logs, setLogs] = useState<DriverLog[]>([]);
  const [versions, setVersions] = useState<Snapshot[]>(() => userId ? readLocal(userId, 'versions', []) : []);
  const [calibrations, setCalibrations] = useState<Record<string, Calibration>>(() =>
    userId ? readLocal(userId, 'calibrations', {}) : {});
  const [loading, setLoading] = useState(!!userId);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function cache(items: Profile[]) {
    if (!userId) return;
    try { localStorage.setItem(cacheKey(userId), JSON.stringify(items)); }
    catch { setError('Datele sunt în cont, dar copia locală nu a putut fi actualizată.'); }
  }

  useEffect(() => {
    if (!userId || !supabase) return;
    let alive = true;
    Promise.all([
      supabase.from('gear_profiles').select('*').order('created_at', { ascending: false }),
      supabase.from('driver_logs').select('*').order('created_at', { ascending: false }),
    ]).then(([items, notes]) => {
      if (!alive) return;
      if (!items.error) {
        setProfiles(items.data as Profile[]);
        cache(items.data as Profile[]);
      }
      if (!notes.error) setLogs(notes.data as DriverLog[]);
      if (items.error || notes.error) {
        setLoadFailed(true);
        setError(items.error ? 'Nu am putut încărca profilurile. Verifică conexiunea și reîncarcă aplicația.' :
          'Nu am putut încărca jurnalul. Verifică conexiunea și reîncarcă aplicația.');
      }
    }).catch(() => {
      if (alive) {
        setLoadFailed(true);
        setError('Conexiunea nu este disponibilă. Reîncarcă aplicația pentru a încerca din nou.');
      }
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [userId]);

  function updateProfiles(items: Profile[]) {
    setProfiles(items);
    cache(items);
  }

  function storeProfile(saved: Profile) {
    const original = profiles.find(item => item.id === saved.id);
    updateProfiles([saved, ...profiles.filter(item => item.id !== saved.id)]);
    if (!userId) {
      setVersions(previous => {
        const snapshot = (profile: Profile) => ({ id: crypto.randomUUID(), savedAt: new Date().toISOString(), profile });
        const first = original && !previous.some(v => v.profile.id === saved.id) ? [snapshot(original)] : [];
        return [snapshot(saved), ...first, ...previous];
      });
      return;
    }
    try {
      if (original && !versions.some(v => v.profile.id === saved.id)) saveSnapshot(userId, original);
      setVersions(saveSnapshot(userId, saved));
    } catch { setError('Profilul este salvat, dar istoricul local nu a putut fi actualizat.'); }
  }

  async function run<T>(action: () => Promise<T>, message: string) {
    setBusy(true);
    setError('');
    try { return await action(); }
    catch { setError(message); }
    finally { setBusy(false); }
  }

  function save(profile: Profile, restoring = false) {
    return run(async () => {
      const { id, created_at, user_id, ...fields } = profile;
      const values = { ...fields, name: fields.name.trim(), updated_at: new Date().toISOString() };
      let saved: Profile;
      if (userId) {
        if (!supabase) throw new Error();
        const table = supabase.from('gear_profiles');
        const query = restoring ? table.update(values).eq('id', id).eq('user_id', userId) :
          table.upsert({ ...values, id, user_id: userId });
        const { data, error } = await query.select().single();
        if (error) throw error;
        saved = data as Profile;
      } else {
        saved = { ...profile, ...values };
      }
      storeProfile(saved);
      return saved;
    }, restoring ? 'Nu am putut restaura versiunea.' : 'Nu am putut salva profilul. Verifică conexiunea și încearcă din nou.');
  }

  function remove(id: string) {
    return run(async () => {
      if (userId) {
        const result = await supabase?.from('gear_profiles').delete().eq('id', id).select('id');
        if (result?.data?.length !== 1) throw new Error();
      }
      updateProfiles(profiles.filter(p => p.id !== id));
      return true;
    }, 'Nu am putut șterge profilul. Reîncarcă datele și încearcă din nou.');
  }

  function addNote(note: string, tags: string[]) {
    return run(async () => {
      const values = { user_id: userId ?? '', note: note.trim(), tags };
      let saved: DriverLog;
      if (userId) {
        const result = await supabase?.from('driver_logs').insert(values).select().single();
        if (!result?.data) throw new Error();
        saved = result.data as DriverLog;
      } else {
        saved = { ...values, id: crypto.randomUUID(), created_at: new Date().toISOString() };
      }
      setLogs(current => [saved, ...current]);
      return true;
    }, 'Nu am putut salva nota. Încearcă din nou.');
  }

  function calibrate(id: string, value: Calibration) {
    setCalibrations(current => ({ ...current, [id]: value }));
    if (userId) {
      try { writeCalibration(userId, id, value); }
      catch { setError('Calibrarea nu a putut fi salvată pe acest dispozitiv.'); }
    }
  }

  return {
    profiles, logs, versions, calibrations, busy, loading, loadFailed, error, setError,
    save, storeProfile, remove, addNote, calibrate,
  };
}
