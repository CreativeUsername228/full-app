import { t, locale } from './nexus/i18n';
import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { VaultNavigation } from './nexus/scene-context';
import type { User } from '@supabase/supabase-js';
import { supabase, type Profile } from './lib';
import { useVault } from './use-vault';
import { diff, newProfile } from './profiles';
import { Alert, Brand, Guide, Icon, Modal, games } from './ui';
import { Differences, Fields, History, Readout } from './editor';
import { ConfigEditor } from './config-editor';
import { ProfileLauncher } from './profile-launcher';
import { ImportShare, ShareProfile } from './share-ui';
import mouse from './mouse.webp';

const tagNames: Record<string, string> = {
  FPS: 'FPS', 'Input Lag': t('Input lag', 'Întârziere la intrare'), Visuals: t('Visuals', 'Grafică'), Fix: t('Fix', 'Remediere'),
};
const tags = Object.keys(tagNames);
type Vault = ReturnType<typeof useVault>;
type View = 'settings' | 'config' | 'history' | 'journal';
type Confirmation = { title: string; text: string; action: string; confirm: () => void };

function Journal({ vault, visible }: { vault: Vault; visible: boolean }) {
  const [note, setNote] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (note.trim() && await vault.addNote(note, chosen)) {
      setNote('');
      setChosen([]);
    }
  }
  return <section hidden={!visible} className="journal">
    <h1>{t('System journal', 'Jurnal de sistem')}</h1>
    <form onSubmit={submit}>
      <label>{t('New note', 'Notă nouă')}<textarea value={note} onChange={e => setNote(e.target.value)}
        disabled={vault.busy} placeholder={t('What changed in your system or drivers?', 'Ce ai schimbat la sistem sau la drivere?')} required maxLength={2000} /></label>
      <div className="row">
        <fieldset><legend className="sr-only">{t('Tags', 'Etichete')}</legend>
          {tags.map(tag => <button type="button" key={tag} aria-pressed={chosen.includes(tag)} disabled={vault.busy}
            onClick={() => setChosen(chosen.includes(tag) ? chosen.filter(key => key !== tag) : [...chosen, tag])}>{tagNames[tag]}</button>)}
        </fieldset>
        <button className="primary" disabled={vault.busy || !note.trim()}><Icon name="add" />{t('Add note', 'Adaugă nota')}</button>
      </div>
    </form>
    {!vault.logs.length && <p>{vault.loadFailed ? t('Journal unavailable.', 'Jurnalul nu este disponibil.') : t('No notes yet.', 'Nu ai adăugat încă nicio notă.')}</p>}
    {vault.logs.map(log => <article key={log.id}>
      <div className="row"><time dateTime={log.created_at}>{new Date(log.created_at).toLocaleString(locale)}</time>
        <span>{log.tags.map(key => tagNames[key] ?? key).join(' / ')}</span></div>
      <p>{log.note}</p>
    </article>)}
  </section>;
}

function ProfileList({ profiles, activeId, onOpen, loading }: {
  profiles: Profile[]; activeId?: string; onOpen: (item: Profile) => void; loading: boolean;
}) {
  const [search, setSearch] = useState('');
  const filter = profiles.length > 5;
  const items = filter ? profiles.filter(p =>
    (p.name + ' ' + p.game).toLocaleLowerCase(locale).includes(search.trim().toLocaleLowerCase(locale))) : profiles;
  return <>
    <div className="list-caption">{t('Profiles', 'Profiluri')} <span>{profiles.length}</span></div>
    {filter && <label className="search"><Icon name="search" size={16} />
      <input type="search" placeholder={t('Search profiles', 'Caută profil')} aria-label={t('Search profiles', 'Caută profil')} value={search} onChange={e => setSearch(e.target.value)} /></label>}
    <div className="profiles">
      {loading && !profiles.length ? [1, 2, 3].map(n =>
        <div key={n} className="profile placeholder" aria-hidden="true"><i /><span><i /><i /></span></div>) :
        items.map(item => <button key={item.id} className="profile" onClick={() => onOpen(item)}
          aria-current={activeId === item.id ? 'page' : undefined}>
          <Icon name={games.find(game => game === item.game) ?? 'game'} size={20} />
          <span><strong>{item.name}</strong><small>{item.game} · {item.dpi} DPI</small></span>
        </button>)}
      {!loading && !items.length && <p>{profiles.length ? t('No results.', 'Niciun rezultat.') : t('No saved profiles.', 'Niciun profil salvat.')}</p>}
    </div>
  </>;
}

function Status({ vault, demo, dirty }: { vault: Vault; demo: boolean; dirty: boolean }) {
  const message = vault.loading ? t('Loading', 'Se încarcă') : vault.busy ? t('Saving', 'Se salvează') :
    vault.loadFailed ? t('Incomplete data', 'Încărcare incompletă') : vault.error ? t('Error', 'Eroare') : dirty ? t('Unsaved changes', 'Modificări nesalvate') :
    demo ? t('Saved locally', 'Salvat local') : t('Synced', 'Sincronizat');
  return <span className={'status' + (vault.error || vault.loadFailed ? ' failed' : dirty ? ' changed' : '')} role="status">
    <i />{message}
  </span>;
}

export function Workspace({ user, exitDemo, home }: { user?: User; exitDemo: () => void; home: () => void }) {
  const vault = useVault(user?.id);
  const { profiles, busy, loading, error, setError } = vault;
  const [activeId, setActiveId] = useState('');
  const [edit, setEdit] = useState<Profile | null>(null);
  const [view, setView] = useState<View>('settings');
  const [compact, setCompact] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [showChanges, setShowChanges] = useState(false);
  const [configDirty, setConfigDirty] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const current = profiles.find(p => p.id === activeId) ?? profiles[0];
  const profile = edit ?? current;
  const creating = !!edit && edit.id !== current?.id;
  const changes = edit && !creating ? diff(current, edit) : [];
  const dirty = creating || changes.length > 0 || configDirty;
  const demo = !user;
  const versions = vault.versions.filter(v => v.profile.id === profile?.id);
  const blocked = busy || loading || vault.loadFailed;
  const navigationGuard = useContext(VaultNavigation);
  useEffect(() => {
    if (!navigationGuard) return;
    navigationGuard.current = action => { if (!busy) guard(action); };
    return () => { navigationGuard.current = null; };
  }, [navigationGuard, busy, dirty]);

  useEffect(() => {
    if (creating) nameField.current?.focus();
  }, [creating, view]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function navigate(next: View) {
    if (next !== 'config') setConfigDirty(false);
    setMenu(false);
    setView(next);
    window.scrollTo(0, 0);
  }

  function switchTab(next: View) {
    if (configDirty && next !== 'config') guard(() => navigate(next));
    else navigate(next);
  }

  function open(item: Profile) {
    setActiveId(item.id);
    setEdit(null);
    setShowChanges(false);
    navigate('settings');
  }

  function guard(action: () => void) {
    setMenu(false);
    if (!dirty) return action();
    setConfirm({ title: t('Discard changes?', 'Renunți la modificări?'), text: t('Unsaved changes will be lost.', 'Modificările nesalvate se vor pierde.'),
      action: t('Discard changes', 'Renunță la modificări'), confirm: action });
  }

  function startProfile() {
    guard(() => {
      setEdit({ ...newProfile(vault.owner), game: user ? 'CS2' : '' });
      navigate('settings');
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (blocked || !profile || !dirty) return;
    if (!profile.name.trim()) {
      nameField.current?.focus();
      setError(t('Enter a profile name.', 'Introdu un nume pentru profil.'));
      return;
    }
    const saved = await vault.save(profile);
    if (saved) open(saved);
  }

  async function exit() {
    if (demo) return exitDemo();
    const result = await supabase?.auth.signOut();
    if (result?.error) setError(t('Could not sign out. Try again.', 'Deconectarea nu a reușit. Încearcă din nou.'));
  }

  function remove() {
    setConfirm({ title: t('Delete profile?', 'Ștergi profilul?'), text: t(
      `“${current.name}” and its config history on this device will be permanently deleted. To keep your configs, cancel and back them up first.`,
      `Profilul „${current.name}” și istoricul configurațiilor de pe acest dispozitiv vor fi șterse definitiv. Pentru a păstra configurațiile, anulează și exportă o copie.`),
      action: t('Delete profile', 'Șterge profilul'), confirm: async () => {
        if (await vault.remove(current.id)) {
          setActiveId('');
          setEdit(null);
          navigate('settings');
        }
      } });
  }

  function restore(snapshot: Profile) {
    setConfirm({ title: t('Restore version?', 'Restaurezi versiunea?'), text: t('This version will replace the current settings and unsaved changes.', 'Versiunea aleasă va înlocui setările actuale și modificările nesalvate.'),
      action: t('Restore', 'Restaurează'), confirm: async () => {
        const saved = await vault.save(snapshot, true);
        if (saved) open(saved);
      } });
  }

  const importer = user && <ImportShare disabled={blocked || dirty} onImported={item => { vault.storeProfile(item); open(item); }} />;
  const navigation = <nav aria-label={t('Workspace', 'Spațiu de lucru')}>
    <div className="nav-actions">
      <button className={dirty ? 'secondary' : 'primary'} onClick={startProfile} disabled={blocked}><Icon name="add" />{t('New profile', 'Profil nou')}</button>
      {importer}
      <button className="journal-link" onClick={() => switchTab('journal')} aria-current={view === 'journal' ? 'page' : undefined}>
        <Icon name="book" />{t('System journal', 'Jurnal de sistem')}
      </button>
    </div>
    <ProfileList profiles={profiles} loading={loading} activeId={view !== 'journal' ? profile?.id : undefined}
      onOpen={item => {
        if (busy) return;
        if (item.id === profile?.id) switchTab('settings');
        else guard(() => open(item));
      }} />
    <div className="account">
      <div>
        <strong>{demo ? t('Local vault', 'Seif local') : user.email}</strong>
        <small>{demo ? t('Saved on this device', 'Salvat pe acest dispozitiv') : t('Google account', 'Cont Google')}</small>
      </div>
      <button className="icon-btn" disabled={busy} onClick={() => guard(exit)}
        aria-label={demo ? t('Leave local vault', 'Ieși din seiful local') : t('Sign out', 'Deconectare')} title={demo ? t('Leave local vault', 'Ieși din seiful local') : t('Sign out', 'Deconectare')}>
        <Icon name="exit" />
      </button>
    </div>
  </nav>;

  return <div className={'workspace' + (compact ? ' compact' : '')}>
    <aside className="sidebar"><Brand />{navigation}</aside>
    {menu && <Modal title={t('Navigation', 'Navigare')} onClose={() => setMenu(false)}>{navigation}</Modal>}
    <div className="desk">
      <header className="bar row">
        <div className="crumb">
          <button className="icon-btn menu-btn" aria-label={t('Open menu', 'Deschide meniul')} onClick={() => setMenu(true)}><Icon name="menu" size={21} /></button>
          <button className="icon-btn" disabled={busy} aria-label={t('Back to NEXUS', 'Înapoi la NEXUS')} title={t('Back to NEXUS', 'Înapoi la NEXUS')} onClick={() => guard(home)}><Icon name="back" /></button>
          <span>{demo ? t('Local vault', 'Seif local') : 'Gear & Config Vault'}</span>
          <span className="crumb-detail"> / </span>
          <strong className="crumb-detail">{view === 'journal' ? t('System journal', 'Jurnal de sistem') : t('Profiles', 'Profiluri')}</strong>
        </div>
        <div className="tools">
          <Status vault={vault} demo={demo || view === 'config'} dirty={dirty} />
          <button className="icon-btn" title={t('Compact mode', 'Mod compact')} aria-label={t('Compact mode', 'Mod compact')} aria-pressed={compact}
            onClick={() => setCompact(!compact)}><Icon name="compact" /></button>
          <Guide />
        </div>
      </header>
      <main className="canvas">
        {error && <Alert message={error} dismiss={() => setError('')} />}
        {vault.loadFailed && <button className="secondary retry" onClick={() => location.reload()}>{t('Reload data', 'Reîncarcă datele')}</button>}
        <Journal vault={vault} visible={view === 'journal'} />
        {view !== 'journal' && (loading && !profiles.length ?
          <div className="loading-grid" role="status" aria-label={t('Loading profile', 'Se încarcă profilul')}>
            <i /><i />{[1, 2, 3, 4, 5, 6].map(n => <i key={n} />)}
          </div> : profile ? <>
            <div className="profile-heading row">
              <h1><label className="name-field">
                <input ref={nameField} aria-label={t('Profile name', 'Nume profil')} form="profile-form" value={profile.name} required
                  placeholder={t('Profile name', 'Nume profil')} maxLength={120} disabled={view !== 'settings' || blocked}
                  onChange={e => setEdit({ ...profile, name: e.target.value })} />
                {view === 'settings' && <Icon name="edit" size={17} />}
              </label></h1>
              <div className="actions">
                {!creating && <ProfileLauncher owner={vault.owner} profile={profile.id} disabled={busy || loading || dirty} />}
                {user && !creating && view !== 'config' && <ShareProfile key={profile.id} profile={current} disabled={blocked} />}
                {creating && <button disabled={busy} onClick={() => guard(() => setEdit(null))}>{t('Cancel', 'Anulează')}</button>}
                {view === 'settings' && creating && <button className="primary" form="profile-form" disabled={blocked}>
                  <Icon name="save" />{busy ? t('Saving…', 'Se salvează…') : t('Save', 'Salvează')}
                </button>}
              </div>
            </div>
            <div className="tabs">
              <button aria-pressed={view === 'settings'} onClick={() => switchTab('settings')}>
                <Icon name="sliders" size={16} />{t('Settings', 'Configurare')}
              </button>
              {!creating && <button aria-pressed={view === 'config'} disabled={busy || loading || changes.length > 0}
                title={changes.length ? t('Save or cancel your profile edits first.', 'Salvează sau anulează modificările profilului.') : undefined}
                onClick={() => switchTab('config')}>
                <Icon name="code" size={16} />{t('Config & crosshair', 'Config și țintă')}
              </button>}
              {!creating && <button aria-pressed={view === 'history'} onClick={() => switchTab('history')}>
                <Icon name="history" size={16} />{t('Versions', 'Versiuni')} <span>{versions.length}</span>
              </button>}
              {!creating && <button className="icon-btn delete" onClick={remove} disabled={blocked || configDirty} aria-label={t('Delete profile', 'Șterge profilul')} title={t('Delete profile', 'Șterge profilul')}>
                <Icon name="trash" size={17} />
              </button>}
            </div>
            {view === 'config' ?
              <ConfigEditor key={profile.id} owner={vault.owner} profile={profile.id} dirty={configDirty} onDirty={setConfigDirty} /> :
              view === 'history' ?
              <History baseline={current} versions={versions} busy={blocked} dirty={dirty} onRestore={restore} /> :
              <>
                <div className="editor">
                  <form onSubmit={save} id="profile-form">
                    <fieldset disabled={blocked}>
                      <Fields profile={profile} onChange={setEdit} local={demo} calibration={vault.calibrations[profile.id]}
                        onCalibrate={value => vault.calibrate(profile.id, value)} />
                    </fieldset>
                    {creating && <button className="primary mobile-save" disabled={blocked}><Icon name="save" />{t('Save profile', 'Salvează profilul')}</button>}
                  </form>
                  <Readout key={profile.id} profile={profile} profiles={profiles} calibrations={vault.calibrations} />
                </div>
                {changes.length > 0 && <div className="changes">
                  {showChanges && <Differences before={current} after={profile} />}
                  <div className="row">
                    <button onClick={() => setShowChanges(!showChanges)} aria-expanded={showChanges}>
                      {showChanges ? t('Hide changes', 'Ascunde diferențele') : t('Show changes', 'Vezi diferențele')} ({changes.length})
                    </button>
                    <div className="actions">
                      <button onClick={() => { setEdit(null); setShowChanges(false); }} disabled={busy}
                        aria-label={t('Discard changes', 'Anulează modificările')}>{t('Cancel', 'Anulează')}</button>
                      <button className="primary" form="profile-form" disabled={blocked}>
                        <Icon name="save" />{busy ? t('Saving…', 'Se salvează…') : t('Save', 'Salvează')}
                      </button>
                    </div>
                  </div>
                </div>}
              </>}
          </> : !vault.loadFailed && <section className="empty">
            <img src={mouse} alt="" width="1254" height="1254" />
            <h1>{t('Your first profile', 'Primul tău profil')}</h1>
            <p>{t('Pick a game and add your mouse and display settings.', 'Alege un joc și adaugă setările de mouse și ecran.')}</p>
            <div className="actions">
              <button className="primary" onClick={startProfile}><Icon name="add" />{t('Create profile', 'Creează profil')}</button>
              {importer}
            </div>
          </section>)}
      </main>
    </div>
    {confirm && <Modal title={confirm.title} onClose={() => setConfirm(null)}>
      <p>{confirm.text}</p>
      <div className="actions end">
        <button className="secondary" onClick={() => setConfirm(null)}>{t('Cancel', 'Anulează')}</button>
        <button className="primary" onClick={() => { setConfirm(null); confirm.confirm(); }}>{confirm.action}</button>
      </div>
    </Modal>}
  </div>;
}
