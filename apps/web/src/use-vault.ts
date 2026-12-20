import { t } from './nexus/i18n';
import { useEffect, useState } from 'react';
import { cacheKey, supabase, type Calibration, type DriverLog, type Profile } from './lib';
import { localKey, readLocal, replaceLocalList, saveSnapshot, writeCalibration, type Snapshot } from './local-data';
import { removeConfigs } from './config-history';

function cachedProfiles(userId: string) {
  try {
    const value = JSON.parse(localStorage.getItem(cacheKey(userId)) ?? '[]');
    if (Array.isArray(value)) return value.filter(item => item?.user_id === userId &&
      typeof item.id === 'string' && typeof item.game === 'string' && typeof item.name === 'string') as Profile[];
  } catch { /* A bad cache must not prevent loading from the server. */ }
  return [];
}

export function useVault(userId?: string) {
  const owner = userId ?? 'local';
  const [profiles, setProfiles] = useState(() => cachedProfiles(owner));
  const [logs, setLogs] = useState<DriverLog[]>(() => userId ? [] :
    readLocal<DriverLog[]>(owner, 'logs', []).filter(log => typeof log?.note === 'string' && Array.isArray(log.tags)));
  const [versions, setVersions] = useState<Snapshot[]>(() =>
    readLocal<Snapshot[]>(owner, 'versions', []).filter(item => typeof item?.profile?.game === 'string'));
  const [calibrations, setCalibrations] = useState<Record<string, Calibration>>(() =>
    readLocal(owner, 'calibrations', {}));
  const [loading, setLoading] = useState(!!userId);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function cache(items: Profile[]) {
    if (!userId) return;
    try { localStorage.setItem(cacheKey(userId), JSON.stringify(items)); }
    catch { setError(t('Data saved to your account, but the local cache could not be updated.', 'Datele sunt în cont, dar copia locală nu a putut fi actualizată.')); }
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
        setError(items.error ? t('Could not load profiles. Check your connection and reload the app.', 'Nu am putut încărca profilurile. Verifică conexiunea și reîncarcă aplicația.') :
          t('Could not load the journal. Check your connection and reload the app.', 'Nu am putut încărca jurnalul. Verifică conexiunea și reîncarcă aplicația.'));
      }
    }).catch(() => {
      if (alive) {
        setLoadFailed(true);
        setError(t('Connection unavailable. Reload the app to try again.', 'Conexiunea nu este disponibilă. Reîncarcă aplicația pentru a încerca din nou.'));
      }
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [userId]);

  function updateProfiles(items: Profile[]) {
    if (!userId) replaceLocalList(owner, 'profiles', profiles, items);
    setProfiles(items);
    cache(items);
  }

  function storeProfile(saved: Profile) {
    const original = profiles.find(item => item.id === saved.id);
    updateProfiles([saved, ...profiles.filter(item => item.id !== saved.id)]);
    try {
      if (original && !versions.some(v => v.profile.id === saved.id)) saveSnapshot(owner, original);
      setVersions(saveSnapshot(owner, saved));
    } catch { setError(t('Profile saved, but local history could not be updated.', 'Profilul este salvat, dar istoricul local nu a putut fi actualizat.')); }
  }

  async function run<T>(action: () => Promise<T>, message: string) {
    setBusy(true);
    setError('');
    try { return await action(); }
    catch {
      setError(userId ? message : t('Local save failed. Check available space and reload if another tab changed the vault.',
        'Salvarea locală a eșuat. Verifică spațiul liber și reîncarcă dacă ai modificat seiful în altă filă.'));
    }
    finally { setBusy(false); }
  }

  function save(profile: Profile, restoring = false) {
    return run(async () => {
      const { id, created_at, user_id, ...fields } = profile;
      const values = { ...fields, name: fields.name.trim(), game: fields.game.trim(), updated_at: new Date().toISOString() };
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
        saved = { ...profile, ...values, user_id: owner };
      }
      storeProfile(saved);
      return saved;
    }, restoring ? t('Could not restore this version.', 'Nu am putut restaura versiunea.') : t('Could not save your profile. Check your connection and try again.', 'Nu am putut salva profilul. Verifică conexiunea și încearcă din nou.'));
  }

  function remove(id: string) {
    return run(async () => {
      if (userId) {
        const result = await supabase?.from('gear_profiles').delete().eq('id', id).select('id');
        if (result?.data?.length !== 1) throw new Error();
      }
      updateProfiles(profiles.filter(p => p.id !== id));
      try {
        removeConfigs(owner, id);
        localStorage.removeItem(localKey(owner, 'launcher:' + id));
      }
      catch { setError(t('Profile deleted, but this device could not clear its config history.',
        'Profil șters, însă istoricul configurațiilor nu a putut fi eliminat de pe dispozitiv.')); }
      return true;
    }, t('Could not delete this profile. Reload and try again.', 'Nu am putut șterge profilul. Reîncarcă datele și încearcă din nou.'));
  }

  function addNote(note: string, tags: string[]) {
    return run(async () => {
      const values = { user_id: owner, note: note.trim(), tags };
      let saved: DriverLog;
      if (userId) {
        const result = await supabase?.from('driver_logs').insert(values).select().single();
        if (!result?.data) throw new Error();
        saved = result.data as DriverLog;
      } else {
        saved = { ...values, id: crypto.randomUUID(), created_at: new Date().toISOString() };
        replaceLocalList(owner, 'logs', logs, [saved, ...logs]);
      }
      setLogs(current => [saved, ...current]);
      return true;
    }, t('Could not save your note. Try again.', 'Nu am putut salva nota. Încearcă din nou.'));
  }

  function calibrate(id: string, value: Calibration) {
    setCalibrations(current => ({ ...current, [id]: value }));
    try { writeCalibration(owner, id, value); }
    catch { setError(t('Could not save calibration on this device.', 'Calibrarea nu a putut fi salvată pe acest dispozitiv.')); }
  }

  return {
    owner, profiles, logs, versions, calibrations, busy, loading, loadFailed, error, setError,
    save, storeProfile, remove, addNote, calibrate,
  };
}
