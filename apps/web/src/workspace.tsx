import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase, type Profile } from './lib';
import { useVault } from './use-vault';
import { diff, newProfile } from './profiles';
import { Alert, Brand, Guide, Icon, Modal } from './ui';
import { Differences, Fields, History, Readout } from './editor';
import { ImportShare, ShareProfile } from './share-ui';
import mouse from './mouse.webp';

const tags = ['FPS', 'Input Lag', 'Visuals', 'Fix'];
type Vault = ReturnType<typeof useVault>;
type View = 'settings' | 'history' | 'journal';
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
    <h1>Jurnal de sistem</h1>
    <form onSubmit={submit}>
      <label>Notă nouă<textarea value={note} onChange={e => setNote(e.target.value)}
        disabled={vault.busy} placeholder="Ce ai schimbat la sistem sau la drivere?" required maxLength={2000} /></label>
      <div className="row">
        <fieldset><legend className="sr-only">Etichete</legend>
          {tags.map(tag => <button type="button" key={tag} aria-pressed={chosen.includes(tag)} disabled={vault.busy}
            onClick={() => setChosen(chosen.includes(tag) ? chosen.filter(t => t !== tag) : [...chosen, tag])}>{tag}</button>)}
        </fieldset>
        <button className="primary" disabled={vault.busy || !note.trim()}><Icon name="add" />Adaugă nota</button>
      </div>
    </form>
    {!vault.logs.length && <p>{vault.loadFailed ? 'Jurnalul nu este disponibil.' : 'Nu ai adăugat încă nicio notă.'}</p>}
    {vault.logs.map(log => <article key={log.id}>
      <div className="row"><time dateTime={log.created_at}>{new Date(log.created_at).toLocaleString('ro-RO')}</time>
        <span>{log.tags.join(' / ')}</span></div>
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
    (p.name + ' ' + p.game).toLocaleLowerCase('ro').includes(search.trim().toLocaleLowerCase('ro'))) : profiles;
  return <>
    <div className="list-caption">Profiluri <span>{profiles.length}</span></div>
    {filter && <label className="search"><Icon name="search" size={16} />
      <input type="search" placeholder="Caută profil" aria-label="Caută profil" value={search} onChange={e => setSearch(e.target.value)} /></label>}
    <div className="profiles">
      {loading && !profiles.length ? [1, 2, 3].map(n =>
        <div key={n} className="profile placeholder" aria-hidden="true"><i /><span><i /><i /></span></div>) :
        items.map(item => <button key={item.id} className="profile" onClick={() => onOpen(item)}
          aria-current={activeId === item.id ? 'page' : undefined}>
          <Icon name={item.game} size={20} />
          <span><strong>{item.name}</strong><small>{item.game} · {item.dpi} DPI</small></span>
        </button>)}
      {!loading && !items.length && <p>{profiles.length ? 'Niciun rezultat.' : 'Niciun profil salvat.'}</p>}
    </div>
  </>;
}

function Status({ vault, demo, dirty }: { vault: Vault; demo: boolean; dirty: boolean }) {
  const message = vault.loading ? 'Se încarcă' : vault.busy ? 'Se salvează' :
    vault.loadFailed ? 'Încărcare incompletă' : vault.error ? 'Eroare' : dirty ? 'Modificări nesalvate' :
    demo ? 'Sesiune temporară' : 'Sincronizat';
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
  const nameField = useRef<HTMLInputElement>(null);
  const current = profiles.find(p => p.id === activeId) ?? profiles[0];
  const profile = edit ?? current;
  const creating = !!edit && edit.id !== current?.id;
  const changes = edit && !creating ? diff(current, edit) : [];
  const dirty = creating || changes.length > 0;
  const demo = !user;
  const versions = vault.versions.filter(v => v.profile.id === profile?.id);
  const blocked = busy || loading || vault.loadFailed;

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
    setMenu(false);
    setView(next);
    window.scrollTo(0, 0);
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
    setConfirm({ title: 'Renunți la modificări?', text: 'Modificările nesalvate ale profilului se vor pierde.',
      action: 'Renunță la modificări', confirm: action });
  }

  function startProfile() {
    guard(() => {
      setEdit(newProfile(user?.id ?? ''));
      navigate('settings');
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (blocked || !profile || !dirty) return;
    if (!profile.name.trim()) {
      nameField.current?.focus();
      setError('Introdu un nume pentru profil.');
      return;
    }
    const saved = await vault.save(profile);
    if (saved) open(saved);
  }

  async function exit() {
    if (demo) return exitDemo();
    const result = await supabase?.auth.signOut();
    if (result?.error) setError('Deconectarea nu a reușit. Încearcă din nou.');
  }

  function remove() {
    setConfirm({ title: 'Ștergi profilul?', text: 'Profilul „' + current.name + '” va fi șters definitiv.',
      action: 'Șterge profilul', confirm: async () => {
        if (await vault.remove(current.id)) {
          setActiveId('');
          setEdit(null);
          navigate('settings');
        }
      } });
  }

  function restore(snapshot: Profile) {
    setConfirm({ title: 'Restaurezi versiunea?', text: 'Versiunea aleasă va înlocui setările actuale și modificările nesalvate.',
      action: 'Restaurează', confirm: async () => {
        const saved = await vault.save(snapshot, true);
        if (saved) open(saved);
      } });
  }

  const importer = user && <ImportShare disabled={blocked || dirty} onImported={item => { vault.storeProfile(item); open(item); }} />;
  const navigation = <nav aria-label="Spațiu de lucru">
    <div className="nav-actions">
      <button className={dirty ? 'secondary' : 'primary'} onClick={startProfile} disabled={blocked}><Icon name="add" />Profil nou</button>
      {importer}
      <button className="journal-link" onClick={() => navigate('journal')} aria-current={view === 'journal' ? 'page' : undefined}>
        <Icon name="book" />Jurnal de sistem
      </button>
    </div>
    <ProfileList profiles={profiles} loading={loading} activeId={view !== 'journal' ? profile?.id : undefined}
      onOpen={item => {
        if (busy) return;
        if (item.id === profile?.id) navigate('settings');
        else guard(() => open(item));
      }} />
    <div className="account">
      <div>
        <strong>{demo ? 'Mod demo' : user.email}</strong>
        <small>{demo ? 'Datele se pierd la ieșire' : 'Cont Google'}</small>
      </div>
      <button className="icon-btn" disabled={busy} onClick={() => guard(exit)}
        aria-label={demo ? 'Ieși din demo' : 'Deconectare'} title={demo ? 'Ieși din demo' : 'Deconectare'}>
        <Icon name="exit" />
      </button>
    </div>
  </nav>;

  return <div className={'workspace' + (compact ? ' compact' : '')}>
    <aside className="sidebar"><Brand />{navigation}</aside>
    {menu && <Modal title="Navigare" onClose={() => setMenu(false)}>{navigation}</Modal>}
    <div className="desk">
      <header className="bar row">
        <div className="crumb">
          <button className="icon-btn menu-btn" aria-label="Deschide meniul" onClick={() => setMenu(true)}><Icon name="menu" size={21} /></button>
          <button className="icon-btn" disabled={busy} aria-label="Înapoi la NEXUS" title="Înapoi la NEXUS" onClick={() => guard(home)}><Icon name="back" /></button>
          <span>{demo ? 'Demo' : 'Gear & Config Vault'}</span>
          <span className="crumb-detail"> / </span>
          <strong className="crumb-detail">{view === 'journal' ? 'Jurnal de sistem' : 'Profiluri'}</strong>
        </div>
        <div className="tools">
          <Status vault={vault} demo={demo} dirty={dirty} />
          <button className="icon-btn" title="Mod compact" aria-label="Mod compact" aria-pressed={compact}
            onClick={() => setCompact(!compact)}><Icon name="compact" /></button>
          <Guide />
        </div>
      </header>
      <main className="canvas">
        {error && <Alert message={error} dismiss={() => setError('')} />}
        {vault.loadFailed && <button className="secondary retry" onClick={() => location.reload()}>Reîncarcă datele</button>}
        <Journal vault={vault} visible={view === 'journal'} />
        {view !== 'journal' && (loading && !profiles.length ?
          <div className="loading-grid" role="status" aria-label="Se încarcă profilul">
            <i /><i />{[1, 2, 3, 4, 5, 6].map(n => <i key={n} />)}
          </div> : profile ? <>
            <div className="profile-heading row">
              <h1><label className="name-field">
                <input ref={nameField} aria-label="Nume profil" form="profile-form" value={profile.name} required
                  placeholder="Nume profil" maxLength={120} disabled={view === 'history' || blocked}
                  onChange={e => setEdit({ ...profile, name: e.target.value })} />
                {view !== 'history' && <Icon name="edit" size={17} />}
              </label></h1>
              <div className="actions">
                {user && !creating && <ShareProfile key={profile.id} profile={current} disabled={blocked} />}
                {creating && <button disabled={busy} onClick={() => guard(() => setEdit(null))}>Anulează</button>}
                {view === 'settings' && creating && <button className="primary" form="profile-form" disabled={blocked}>
                  <Icon name="save" />{busy ? 'Se salvează…' : 'Salvează'}
                </button>}
              </div>
            </div>
            <div className="tabs">
              <button aria-pressed={view === 'settings'} onClick={() => navigate('settings')}>
                <Icon name="sliders" size={16} />Configurare
              </button>
              {!creating && <button aria-pressed={view === 'history'} onClick={() => navigate('history')}>
                <Icon name="history" size={16} />Versiuni <span>{versions.length}</span>
              </button>}
              {!creating && <button className="icon-btn delete" onClick={remove} disabled={blocked} aria-label="Șterge profilul" title="Șterge profilul">
                <Icon name="trash" size={17} />
              </button>}
            </div>
            {view === 'history' ?
              <History baseline={current} versions={versions} busy={blocked} demo={demo} dirty={dirty} onRestore={restore} /> :
              <>
                <div className="editor">
                  <form onSubmit={save} id="profile-form">
                    <fieldset disabled={blocked}>
                      <Fields profile={profile} onChange={setEdit} demo={demo} calibration={vault.calibrations[profile.id]}
                        onCalibrate={value => vault.calibrate(profile.id, value)} />
                    </fieldset>
                    {creating && <button className="primary mobile-save" disabled={blocked}><Icon name="save" />Salvează profilul</button>}
                  </form>
                  <Readout key={profile.id} profile={profile} profiles={profiles} calibrations={vault.calibrations} />
                </div>
                {changes.length > 0 && <div className="changes">
                  {showChanges && <Differences before={current} after={profile} />}
                  <div className="row">
                    <button onClick={() => setShowChanges(!showChanges)} aria-expanded={showChanges}>
                      {showChanges ? 'Ascunde diferențele' : 'Vezi diferențele'} ({changes.length})
                    </button>
                    <div className="actions">
                      <button onClick={() => { setEdit(null); setShowChanges(false); }} disabled={busy}
                        aria-label="Anulează modificările">Anulează</button>
                      <button className="primary" form="profile-form" disabled={blocked}>
                        <Icon name="save" />{busy ? 'Se salvează…' : 'Salvează'}
                      </button>
                    </div>
                  </div>
                </div>}
              </>}
          </> : !vault.loadFailed && <section className="empty">
            <img src={mouse} alt="" width="1254" height="1254" />
            <h1>Primul tău profil</h1>
            <p>Alege un joc și adaugă setările de mouse și ecran.</p>
            <div className="actions">
              <button className="primary" onClick={startProfile}><Icon name="add" />Creează profil</button>
              {importer}
            </div>
          </section>)}
      </main>
    </div>
    {confirm && <Modal title={confirm.title} onClose={() => setConfirm(null)}>
      <p>{confirm.text}</p>
      <div className="actions end">
        <button className="secondary" onClick={() => setConfirm(null)}>Anulează</button>
        <button className="primary" onClick={() => { setConfirm(null); confirm.confirm(); }}>{confirm.action}</button>
      </div>
    </Modal>}
  </div>;
}
