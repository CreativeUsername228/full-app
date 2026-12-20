import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import { aspect, cacheKey, cm360, convertSensitivity, supabase, type Calibration, type DriverLog, type Profile } from './lib';
import { readLocal, saveSnapshot, writeCalibration, type Snapshot } from './local-data';
import { AuthStartError, listenForCallback, signIn } from './auth';
import './style.css';

const tags = ['FPS', 'Input Lag', 'Visuals', 'Fix'];
const integerFields: (keyof Profile)[] = ['polling_rate', 'native_width', 'native_height', 'custom_width', 'custom_height', 'refresh_rate'];
const fields: { key: keyof Profile; label: string; type?: string }[] = [
  {key:'name',label:'Nume profil'}, {key:'mouse_model',label:'Model mouse'}, {key:'dpi',label:'DPI',type:'number'}, {key:'polling_rate',label:'Polling rate (Hz)',type:'number'}, {key:'sensitivity',label:'Sensibilitate',type:'number'}, {key:'ads_sensitivity',label:'Sensibilitate ADS',type:'number'}, {key:'native_width',label:'Lățime nativă',type:'number'}, {key:'native_height',label:'Înălțime nativă',type:'number'}, {key:'custom_width',label:'Lățime custom',type:'number'}, {key:'custom_height',label:'Înălțime custom',type:'number'}, {key:'refresh_rate',label:'Refresh rate (Hz)',type:'number'}
];
const fresh = (userId: string): Profile => ({id: crypto.randomUUID(),user_id:userId,name:'',game:'CS2',mouse_model:'',dpi:800,polling_rate:1000,sensitivity:1,ads_sensitivity:1,native_width:1920,native_height:1080,custom_width:1920,custom_height:1080,refresh_rate:144,scaling_mode:'native'});
const format = (n: number | null, digits = 2) => n !== null && Number.isFinite(n) ? n.toLocaleString('ro-RO',{maximumFractionDigits:digits}) : 'Indisponibil';

function App() {
  const [session,setSession] = useState<Session|null>(null), [authReady,setAuthReady] = useState(false);
  const [profiles,setProfiles] = useState<Profile[]>([]), [logs,setLogs] = useState<DriverLog[]>([]);
  const [draft,setDraft] = useState<Profile|null>(null), [baseline,setBaseline] = useState<Profile|null>(null), [target,setTarget] = useState('');
  const [note,setNote] = useState(''), [selectedTags,setSelectedTags] = useState<string[]>([]), [error,setError] = useState(''), [loading,setLoading] = useState(false), [cached,setCached] = useState(false), [busy,setBusy] = useState(false);
  const [versions,setVersions] = useState<Snapshot[]>([]), [calibrations,setCalibrations] = useState<Record<string, Calibration>>({}), [versionId,setVersionId] = useState('');
  useEffect(() => {
    if (!supabase) { setAuthReady(true); return; }
    let alive = true, stop = () => {};
    listenForCallback(message => alive && setError(message)).then(fn => { if (alive) stop = fn; else fn(); }).catch(() => alive && setError('Callback-ul desktop nu este disponibil.'));
    supabase.auth.getSession().then(({data,error}) => { if (alive) { setSession(data.session); setAuthReady(true); if(error) setError('Sesiunea nu a putut fi citită.'); } }).catch(() => { if (alive) { setAuthReady(true); setError('Sesiunea nu a putut fi citită.'); } });
    const {data} = supabase.auth.onAuthStateChange((_event,next) => { if (alive) setSession(next); });
    return () => { alive = false; stop(); data.subscription.unsubscribe(); };
  }, []);
  const userId = session?.user.id;
  useEffect(() => {
    setProfiles([]); setLogs([]); setDraft(null); setBaseline(null); setCached(false);
    setVersions([]); setCalibrations({}); setVersionId('');
    if (!userId || !supabase) return;
    setVersions(readLocal<Snapshot[]>(userId, 'versions', []));
    setCalibrations(readLocal<Record<string, Calibration>>(userId, 'calibrations', {}));
    let alive = true;
    try { const stored = localStorage.getItem(cacheKey(userId)); if (stored) { setProfiles(JSON.parse(stored)); setCached(true); } } catch { /* Cache is optional. */ }
    setLoading(true);
    Promise.all([supabase.from('gear_profiles').select('*').order('created_at',{ascending:false}),supabase.from('driver_logs').select('*').order('created_at',{ascending:false})]).then(([p,l]) => {
      if (!alive) return;
      if (p.error || l.error) setError('Datele nu au putut fi încărcate. Verifică conexiunea și configurația bazei de date.');
      if (!p.error) { setProfiles(p.data as Profile[]); setCached(false); try { localStorage.setItem(cacheKey(userId), JSON.stringify(p.data)); } catch { /* Cache is optional. */ } }
      if (!l.error) setLogs(l.data as DriverLog[]);
      setLoading(false);
    }).catch(() => { if (alive) { setError('Conexiunea nu este disponibilă.'); setLoading(false); } });
    return () => { alive = false; };
  }, [userId]);
  const changes = useMemo(() => draft && baseline ? fields.concat([{key:'game',label:'Joc'},{key:'scaling_mode',label:'Scaling'}]).filter(field => draft[field.key] !== baseline[field.key]) : [], [draft,baseline]);
  function updateProfiles(next: Profile[]) { setProfiles(next); if (userId) { try { localStorage.setItem(cacheKey(userId),JSON.stringify(next)); } catch { setError('Cache-ul local nu este disponibil.'); } } }
  async function saveProfile(event: React.FormEvent) {
    event.preventDefault(); if (!draft || !supabase || !userId) return;
    if (fields.some(f => f.type === 'number' && (!Number.isFinite(Number(draft[f.key])) || Number(draft[f.key]) <= 0))) { setError('Valorile numerice trebuie să fie pozitive.'); return; }
    if (integerFields.some(key => !Number.isInteger(draft[key]))) { setError('Rezoluția, rata de polling și refresh rate trebuie să fie numere întregi.'); return; }
    setBusy(true); setError('');
    const payload = {...draft, user_id:userId, name:draft.name.trim(), updated_at:new Date().toISOString()};
    if (!payload.name) { setError('Introdu un nume pentru profil.'); setBusy(false); return; }
    const {data,error} = await supabase.from('gear_profiles').upsert(payload).select().single();
    if (error) setError('Profilul nu a fost salvat. Verifică conexiunea și încearcă din nou.');
    else { const saved = data as Profile; updateProfiles([saved,...profiles.filter(p => p.id !== saved.id)]); setDraft(saved); setBaseline({...saved}); try { if (baseline && profiles.some(p => p.id === saved.id) && !versions.some(v => v.profile.id === saved.id)) saveSnapshot(userId,baseline); setVersions(saveSnapshot(userId,saved)); } catch { setError('Profilul este salvat în cont, dar istoricul local nu a putut fi scris.'); } }
    setBusy(false);
  }
  async function deleteProfile() {
    if (!draft || !supabase) return;
    if (!profiles.some(p => p.id === draft.id)) { setDraft(null); setBaseline(null); return; }
    if (!window.confirm('Ștergi acest profil?')) return;
    setBusy(true); const {data,error} = await supabase.from('gear_profiles').delete().eq('id',draft.id).select('id');
    if (error || data.length !== 1) setError('Profilul nu a putut fi șters sau nu mai este disponibil. Reîncarcă datele și încearcă din nou.'); else { updateProfiles(profiles.filter(p => p.id !== draft.id)); setDraft(null); setBaseline(null); }
    setBusy(false);
  }
  async function addLog(event: React.FormEvent) {
    event.preventDefault(); if (!supabase || !userId || !note.trim()) return;
    setBusy(true); const {data,error} = await supabase.from('driver_logs').insert({user_id:userId,note:note.trim(),tags:selectedTags}).select().single();
    if (error) setError('Nota nu a putut fi salvată.'); else { setLogs([data as DriverLog,...logs]); setNote(''); setSelectedTags([]); }
    setBusy(false);
  }
  const other = profiles.find(p => p.id === target);
  const calibration = draft ? calibrations[draft.id] : undefined;
  const profileVersions = draft ? versions.filter(version => version.profile.id === draft.id) : [];
  function updateCalibration(value: Calibration) {
    if (!draft || !userId) return;
    setCalibrations(current => ({...current, [draft.id]: value}));
    try { writeCalibration(userId,draft.id,value); } catch { setError('Calibrarea nu a putut fi salvată local.'); }
  }
  async function restoreVersion() {
    const version = profileVersions.find(item => item.id === versionId);
    if (!version || !supabase || !userId) return;
    setBusy(true); setError('');
    if (!window.confirm('Restaurarea înlocuiește profilul curent. Continui?')) { setBusy(false); return; }
    const {id, user_id, created_at, ...fieldsToRestore} = version.profile;
    void user_id; void created_at;
    const {data,error} = await supabase.from('gear_profiles').update({...fieldsToRestore,updated_at:new Date().toISOString()}).eq('id',id).eq('user_id',userId).select().single();
    if (error) setError('Versiunea nu a putut fi restaurată.');
    else { const saved = data as Profile; updateProfiles([saved,...profiles.filter(p => p.id !== saved.id)]); setDraft(saved); setBaseline({...saved}); try { setVersions(saveSnapshot(userId,saved)); } catch { setError('Versiunea a fost restaurată, dar istoricul local nu a putut fi actualizat.'); } }
    setBusy(false);
  }
  return <div className="app"><header><a href="#top" className="wordmark"><span className="mark">G</span><span>Gear &amp; Config <b>Vault</b></span></a><div className="account">{session ? <><span>{session.user.email}</span><button onClick={() => void supabase?.auth.signOut()}>Deconectare</button></> : <span>Configurările tale, într-un singur loc.</span>}</div></header><main id="top"><div className="intro"><div><p className="eyebrow">SPAȚIUL TĂU DE CONFIGURARE</p><h1>Setările tale.<br/><span>Sub control.</span></h1><p>Păstrează profilurile de echipament, compară schimbările și notează ce funcționează.</p></div><div className="intro-aside"><span>GEAR / DISPLAY / SYSTEM</span><strong>Un loc pentru<br/>detaliile care contează.</strong></div></div>
  {error && <div role="alert" className="alert">{error}<button onClick={() => setError('')} aria-label="Închide mesajul">×</button></div>}
  {!authReady ? <p role="status">Se verifică sesiunea...</p> : !session ? <section className="signin"><h2>Începe cu profilul tău</h2><p>Conectează-te pentru a sincroniza setările între web și desktop.</p><button className="primary" disabled={!supabase} onClick={() => signIn().catch(error => setError(error instanceof AuthStartError ? error.message : 'Autentificarea nu a putut fi pornită. Verifică conexiunea și încearcă din nou.'))}>Continuă cu Google</button>{!supabase && <p role="status">Configurează VITE_SUPABASE_URL și VITE_SUPABASE_ANON_KEY pentru autentificare.</p>}</section> : <>
  <div className="workspace"><aside className="sidebar"><div className="row"><div><p className="eyebrow">COLECȚIA TA</p><h2>Profiluri</h2></div><button className="square" aria-label="Profil nou" onClick={() => { const item = fresh(session.user.id); setDraft(item); setBaseline({...item}); }}>+</button></div>{loading && <p role="status">Se încarcă...</p>}{cached && <p className="notice">Se afișează copia locală.</p>}{!loading && profiles.length === 0 && <p className="muted">Nu ai încă profiluri. Adaugă primul profil.</p>}<div className="profile-list">{profiles.map(p => <button key={p.id} className={draft?.id === p.id ? 'selected' : ''} onClick={() => {setDraft({...p});setBaseline({...p});}}><strong>{p.name}</strong><span>{p.game} · {p.dpi} DPI</span></button>)}</div></aside>
  <div className="content">{draft ? <><div className="row content-title"><div><p className="eyebrow">PROFIL / EDITARE</p><h2>{draft.name || 'Profil nou'}</h2></div><button className="text-button" onClick={() => void deleteProfile()} disabled={busy}>Șterge profilul</button></div><form onSubmit={saveProfile}><div className="form-grid"><label>Joc<select value={draft.game} onChange={e => setDraft({...draft,game:e.target.value as Profile['game']})}>{['CS2','Valorant','Fortnite','Roblox'].map(x => <option key={x}>{x}</option>)}</select></label>{fields.map(field => <label key={field.key}>{field.label}<input required={field.key !== 'mouse_model'} type={field.type || 'text'} min={field.type === 'number' ? '0.000001' : undefined} step={field.type === 'number' ? 'any' : undefined} value={String(draft[field.key] ?? '')} onChange={e => setDraft({...draft,[field.key]:field.type === 'number' ? Number(e.target.value) : e.target.value})}/></label>)}<label>Scaling<select value={draft.scaling_mode} onChange={e => setDraft({...draft,scaling_mode:e.target.value})}><option value="native">Nativ</option><option value="stretched">Stretched</option><option value="aspect">Aspect ratio</option><option value="centered">Centrat</option></select></label></div><div className="actions"><button className="primary" disabled={busy}>{busy ? 'Se salvează...' : 'Salvează profilul'}</button><span className="muted">Salvat în contul tău și în cache-ul local.</span></div></form>
  {(draft.game === 'Fortnite' || draft.game === 'Roblox') && <section className="calibration"><h3>Calibrare estimată: {draft.game}</h3><p>Rezultatul depinde de joc, mod, setări și accelerație. Introdu coeficienții măsurați pentru configurația ta; nu sunt valori confirmate. Se păstrează numai pe acest dispozitiv.</p><div className="form-grid"><label>Scara sensibilității<select value={calibration?.mode ?? 'multiplier'} onChange={e => updateCalibration({yaw:calibration?.yaw ?? 0,scale:calibration?.scale ?? 1,mode:e.target.value as Calibration['mode']})}><option value="multiplier">Multiplicator direct</option><option value="percent">Procent (0–100)</option></select></label><label>Yaw (grade / count la sensibilitate 1)<input type="number" min="0" step="any" value={calibration?.yaw ?? ''} onChange={e => updateCalibration({yaw:Number(e.target.value),scale:calibration?.scale ?? 1,mode:calibration?.mode ?? 'multiplier'})}/></label><label>Factor de scalare al modului<input type="number" min="0" step="any" value={calibration?.scale ?? 1} onChange={e => updateCalibration({yaw:calibration?.yaw ?? 0,scale:Number(e.target.value),mode:calibration?.mode ?? 'multiplier'})}/></label></div></section>}
  <section className="metrics"><div><span>eDPI</span><strong>{format(draft.dpi * draft.sensitivity)}</strong></div><div><span>cm / 360° {calibration ? '(estimat)' : ''}</span><strong>{format(cm360(draft,calibration))}</strong></div><div><span>Aspect ratio</span><strong>{aspect(draft.custom_width,draft.custom_height)}</strong></div><div><span>Stretch factor</span><strong>{format(draft.native_height > 0 && draft.custom_width > 0 && draft.custom_height > 0 ? (draft.native_width/draft.native_height)/(draft.custom_width/draft.custom_height) : null)}×</strong></div></section><p className="footnote">eDPI = DPI × sensibilitate brută; scările diferă între jocuri. CS2 și Valorant folosesc yaw implicit. Fortnite și Roblox folosesc calibrare introdusă manual, estimată. Stretch factor compară rapoartele geometrice.</p>
  <section className="compare"><div><p className="eyebrow">ÎNAINTE / DUPĂ</p><h3>Ce s-a schimbat</h3></div>{changes.length ? <ul>{changes.map(f => <li key={f.key}><span>{f.label}</span><span>{String(baseline?.[f.key])} → {String(draft[f.key])}</span></li>)}</ul> : <p className="muted">Nu există modificări nesalvate.</p>}<h3>Versiuni salvate pe acest dispozitiv</h3><p className="muted">Istoricul nu se sincronizează între dispozitive și poate fi șters odată cu datele browserului.</p>{profileVersions.length ? <><label>Versiune<select value={versionId} onChange={e => setVersionId(e.target.value)}><option value="">Alege o versiune</option>{profileVersions.map(v => <option key={v.id} value={v.id}>{new Date(v.savedAt).toLocaleString('ro-RO')} · {v.profile.name}</option>)}</select></label><button className="secondary" disabled={busy || !profileVersions.some(v => v.id === versionId)} onClick={() => void restoreVersion()}>Restaurează versiunea aleasă</button></> : <p className="muted">Nu există versiuni locale pentru acest profil.</p>}</section><section className="convert"><h3>Conversie sensibilitate</h3><label>Profil țintă<select value={target} onChange={e => setTarget(e.target.value)}><option value="">Alege un profil</option>{profiles.filter(p => p.id !== draft.id).map(p => <option value={p.id} key={p.id}>{p.name} · {p.game}</option>)}</select></label><p>{other ? `Sensibilitate echivalentă estimată: ${format(convertSensitivity(draft,other,calibration,calibrations[other.id]), 4)}` : 'Selectează un profil pentru comparație.'}</p></section></> : <div className="empty"><h2>Alege un profil</h2><p>Selectează un profil din colecție sau creează unul nou.</p><button className="secondary" onClick={() => {const item=fresh(session.user.id);setDraft(item);setBaseline({...item});}}>Creează profil</button></div>}</div></div>
  <section className="logs"><div><p className="eyebrow">NOTE DE SISTEM</p><h2>Driver / System Log</h2><p className="muted">Păstrează observațiile lângă setările tale.</p></div><div><form onSubmit={addLog}><label htmlFor="log-note">Notă</label><textarea id="log-note" value={note} onChange={e => setNote(e.target.value)} maxLength={2000} required placeholder="Ce ai schimbat sau observat?"/><fieldset><legend>Etichete</legend>{tags.map(tag => <label className="tag" key={tag}><input type="checkbox" checked={selectedTags.includes(tag)} onChange={() => setSelectedTags(selectedTags.includes(tag) ? selectedTags.filter(t => t !== tag) : [...selectedTags,tag])}/>{tag}</label>)}</fieldset><button className="primary" disabled={busy}>Adaugă nota</button></form><div className="log-list">{!loading && logs.length === 0 && <p className="muted">Nu există note încă.</p>}{logs.map(log => <article key={log.id}><div className="row"><time>{new Date(log.created_at).toLocaleDateString('ro-RO')}</time><span>{log.tags.join(' / ')}</span></div><p>{log.note}</p></article>)}</div></div></section></>}
  </main><footer>Gear &amp; Config Vault <span>Setări clare. Decizii mai bune.</span></footer></div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
