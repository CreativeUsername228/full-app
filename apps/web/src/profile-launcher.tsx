import { useContext, useState } from 'react';
import { localKey, readLocal } from './local-data';
import { t } from './nexus/i18n';
import { SceneContext } from './nexus/scene-context';
import { Icon, Modal } from './ui';

type Props = { owner: string; profile: string; disabled: boolean };

export function ProfileLauncher({ owner, profile, disabled }: Props) {
  const api = useContext(SceneContext);
  if (!api) return null;
  return <Launcher key={profile} owner={owner} profile={profile} disabled={disabled} api={api} />;
}

function Launcher({ owner, profile, disabled, api }: Props & { api: NonNullable<React.ContextType<typeof SceneContext>> }) {
  const name = 'launcher:' + profile;
  const [linkedId, setLinkedId] = useState(() => readLocal<string>(owner, name, ''));
  const [choice, setChoice] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const scene = api.scenes.find(item => item.id === linkedId);
  const label = scene ? t('Change linked scene', 'Schimbă scena asociată') : t('Link scene', 'Asociază o scenă');

  function save(id: string) {
    try {
      if (id) localStorage.setItem(localKey(owner, name), JSON.stringify(id));
      else localStorage.removeItem(localKey(owner, name));
      setLinkedId(id);
      setChoice(null);
    } catch { setError(true); }
  }

  return <>
    {scene && <button className="primary profile-launch" disabled={disabled || api.busy}
      title={scene.name} onClick={() => api.run(scene.id)}>
      <Icon name="play" size={16} /><span>{scene.name}</span>
    </button>}
    <button className={scene ? 'icon-btn' : 'secondary'} title={label} aria-label={label}
      disabled={disabled || api.busy} onClick={() => { setChoice(scene?.id ?? ''); setError(false); }}>
      <Icon name="workflow" size={16} />{!scene && label}
    </button>
    {choice !== null && <Modal title={label} onClose={() => setChoice(null)}>
      <p>{t('Choose a scene to run from this profile on this PC. Set the game, power plan and screen mode in Automations.',
        'Alege o scenă de pornit din acest profil pe acest PC. Configurează jocul, planul energetic și ecranul în Automatizări.')}</p>
      {linkedId && !scene && <p className="warning">{t('The linked scene is no longer available.', 'Scena asociată nu mai este disponibilă.')}</p>}
      {api.scenes.length > 0 && <label>{t('Scene', 'Scenă')}
        <select value={choice} onChange={e => setChoice(e.target.value)}>
          <option value="">{t('No linked scene', 'Fără scenă asociată')}</option>
          {api.scenes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      {error && <p className="warning" role="alert">{t('Could not save this link. Check local storage.', 'Asocierea nu a fost salvată. Verifică stocarea locală.')}</p>}
      <div className="actions end">
        <button className="secondary" onClick={api.openEditor}>{t('Open Automations', 'Deschide Automatizări')}</button>
        {(api.scenes.length > 0 || linkedId) && <button className="primary" disabled={choice === linkedId}
          onClick={() => save(choice)}>{choice ? t('Link scene', 'Asociază scena') : t('Unlink', 'Dezasociază')}</button>}
      </div>
    </Modal>}
  </>;
}
