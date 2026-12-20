import { t, locale } from './nexus/i18n';
import { useState } from 'react';
import { aspect, cm360, convertSensitivity, type Profile, type Calibration } from './lib';
import { diff, format, integerFields, labels, needsCalibration, scaling, type NumericKey } from './profiles';
import { Icon, games } from './ui';
import mouse from './mouse.webp';
import type { Snapshot } from './local-data';

type FieldsProps = {
  profile: Profile;
  calibration?: Calibration;
  onChange: (profile: Profile) => void;
  onCalibrate: (value: Calibration) => void;
  local: boolean;
};

export function Fields({ profile, onChange, calibration, onCalibrate, local }: FieldsProps) {
  const manual = needsCalibration(profile);
  const settings: Calibration = calibration ?? { mode: 'multiplier', yaw: 0, scale: 1 };

  function numberInput(key: NumericKey, unit?: string) {
    const integer = integerFields.includes(key);
    return <span className="number">
      <input type="number" aria-label={labels[key]} required min={integer ? 1 : 0.000001}
        step={integer ? 1 : 'any'} value={profile[key] || ''}
        onChange={event => onChange({ ...profile, [key]: Number(event.target.value) })} />
      {unit && <span>{unit}</span>}
    </span>;
  }

  return <>
    <section className="setting">
      <h2><Icon name="mouse" size={20} />Mouse</h2>
      <div className="form-grid">
        <label>{t('Game', 'Joc')}{local ?
          <><input list="known-games" required pattern=".*\S.*" maxLength={100} value={profile.game}
            placeholder={t('Type or choose a game', 'Scrie sau alege un joc')}
            onChange={e => onChange({ ...profile, game: e.target.value })} />
          <datalist id="known-games">{games.map(game => <option key={game} value={game} />)}</datalist></> :
          <select value={profile.game} onChange={e => onChange({ ...profile, game: e.target.value })}>
            {games.map(game => <option key={game}>{game}</option>)}
          </select>}</label>
        <label>{t('Mouse model', 'Model mouse')}<input value={profile.mouse_model} placeholder={t('Optional', 'Opțional')}
          onChange={e => onChange({ ...profile, mouse_model: e.target.value })} /></label>
        <label>DPI{numberInput('dpi')}</label>
        <label>Polling rate{numberInput('polling_rate', 'Hz')}</label>
        <label>{t('Sensitivity', 'Sensibilitate')}{numberInput('sensitivity', manual && settings.mode === 'percent' ? '%' : undefined)}</label>
        <label>{t('ADS sensitivity', 'Sensibilitate ADS')}{numberInput('ads_sensitivity')}</label>
      </div>
      {manual && profile.game.trim() && <div className="calibration">
        <h3>{t('Calibrate', 'Calibrare pentru')} {profile.game}</h3>
        <p>{t('Enter values measured in the game. Results are estimates.', 'Introdu valorile măsurate în joc. Rezultatele sunt estimări.')} {t('Calibration stays on this device.', 'Calibrarea rămâne pe acest dispozitiv.')}</p>
        <div className="form-grid">
          <label className="wide">{t('Sensitivity scale', 'Scara sensibilității')}<select value={settings.mode}
            onChange={e => onCalibrate({ ...settings, mode: e.target.value as Calibration['mode'] })}>
            <option value="multiplier">{t('Direct multiplier', 'Multiplicator direct')}</option>
            <option value="percent">{t('Percentage (0–100)', 'Procent (0–100)')}</option>
          </select></label>
          <label>{t('Yaw (°/count at 1)', 'Yaw (°/count la 1)')}<input type="number" min="0" step="any" value={settings.yaw || ''}
            onChange={e => onCalibrate({ ...settings, yaw: Number(e.target.value) })} /></label>
          <label>{t('Scale factor', 'Factor de scalare')}<input type="number" min="0" step="any" value={settings.scale || ''}
            onChange={e => onCalibrate({ ...settings, scale: Number(e.target.value) })} /></label>
        </div>
      </div>}
    </section>
    <section className="setting">
      <h2><Icon name="screen" size={20} />{t('Display', 'Ecran')}</h2>
      <div className="form-grid">
        <fieldset><legend>{t('Native resolution', 'Rezoluție nativă')}</legend>
          <div className="resolution">{numberInput('native_width')} × {numberInput('native_height')}</div>
        </fieldset>
        <fieldset><legend>{t('In-game resolution', 'Rezoluție în joc')}</legend>
          <div className="resolution">{numberInput('custom_width')} × {numberInput('custom_height')}</div>
        </fieldset>
        <label>{t('Refresh rate', 'Rată de refresh')}{numberInput('refresh_rate', 'Hz')}</label>
        <label>{t('Scaling', 'Scalare')}<select value={profile.scaling_mode} onChange={e => onChange({ ...profile, scaling_mode: e.target.value })}>
          {Object.entries(scaling).map(([key, text]) => <option value={key} key={key}>{text}</option>)}
        </select></label>
      </div>
    </section>
  </>;
}

export function Readout({ profile, profiles, calibrations }: {
  profile: Profile; profiles: Profile[]; calibrations: Record<string, Calibration>;
}) {
  const [target, setTarget] = useState('');
  const [explain, setExplain] = useState(false);
  const others = profiles.filter(p => p.id !== profile.id);
  const other = others.find(p => p.id === target) ?? others[0];
  const calibration = calibrations[profile.id];
  const { native_width: nw, native_height: nh, custom_width: w, custom_height: h } = profile;
  const ratio = [nw, nh, w, h].every(n => n > 0) ? (nw / nh) / (w / h) : null;
  const distance = cm360(profile, calibration);
  const edpi = profile.sensitivity > 0 && profile.dpi > 0 ? profile.dpi * profile.sensitivity : null;
  const converted = other ? convertSensitivity(profile, other, calibration, calibrations[other.id]) : null;
  return <aside className="readout" aria-label={t('Live calculations', 'Calcule în timp real')}>
    <div className="instrument">
      <div className="sensor">
        <img src={mouse} alt="" width="1254" height="1254" />
        <dl>
          <dt>eDPI</dt><dd>{format(edpi)}</dd>
          <dt>cm / 360°{needsCalibration(profile) && ' (est.)'}</dt><dd>{format(distance)}</dd>
        </dl>
      </div>
      <dl className="ratios">
        <div><dt>{t('Aspect ratio', 'Raport de aspect')}</dt><dd>{aspect(w, h)}</dd></div>
        <div><dt>{t('Stretch factor', 'Factor de stretch')}</dt><dd>{format(ratio)}{ratio && '×'}</dd></div>
      </dl>
      <button className="explain" aria-expanded={explain} onClick={() => setExplain(!explain)}>
        <Icon name="help" size={15} />{t('How is this calculated?', 'Cum se calculează?')}
      </button>
      {explain && <p className="explanation">{t('eDPI is DPI multiplied by raw sensitivity. Distance per turn uses the game’s yaw or your calibration. Stretch compares the native and in-game aspect ratios.', 'eDPI este produsul dintre DPI și sensibilitatea brută. Distanța pentru o rotație folosește yaw-ul jocului sau calibrarea manuală. Factorul de stretch compară raportul nativ cu cel din joc.')}</p>}
    </div>
    <section className="converter">
      <h2><Icon name="convert" size={19} />{t('Conversion', 'Conversie')}</h2>
      {other ? <>
        <label>{t('Target profile', 'Profil țintă')}<select value={other.id} onChange={event => setTarget(event.target.value)}>
          {others.map(p => <option key={p.id} value={p.id}>{p.name} · {p.dpi} DPI</option>)}
        </select></label>
        {converted !== null ?
          <div className="result" role="status"><span>{t('Sensitivity in', 'Sensibilitate în')} {other.game}{(needsCalibration(profile) || needsCalibration(other)) && ' (est.)'}</span>
            <strong>{format(converted, 4)}{needsCalibration(other) && calibrations[other.id]?.mode === 'percent' && '%'}</strong>
          </div> :
          <p role="status">{t('Check DPI, sensitivity and calibration for both profiles.', 'Verifică DPI, sensibilitatea și calibrarea ambelor profiluri.')}</p>}
      </> : <p>{t('Save a second profile to convert sensitivity between games.', 'Salvează un al doilea profil pentru a converti sensibilitatea între jocuri.')}</p>}
    </section>
  </aside>;
}

export function Differences({ before, after }: { before: Profile; after: Profile }) {
  const changes = diff(before, after);
  if (!changes.length) return <p>{t('Values match.', 'Valorile sunt identice.')}</p>;
  return <ul className="differences">
    {changes.map(key => {
      const value = (p: Profile) => key === 'scaling_mode' ? scaling[p[key]] : String(p[key]) || t('Unspecified', 'Nespecificat');
      return <li key={key}><span>{labels[key]}</span><span>{value(before)}<Icon name="next" size={15} /><strong>{value(after)}</strong></span></li>;
    })}
  </ul>;
}

export function History({ versions, baseline, onRestore, dirty, busy }: {
  versions: Snapshot[]; baseline: Profile; onRestore: (value: Profile) => void;
  dirty: boolean; busy: boolean;
}) {
  const [selected, setSelected] = useState('');
  const current = versions.find(v => v.id === selected) ?? versions.find(v => diff(baseline, v.profile).length) ?? versions[0];
  const same = current && !diff(baseline, current.profile).length;
  return <section className="history">
    <h2>{t('Local history', 'Istoric local')}</h2>
    <p>{t('Versions are stored on this device. Clearing local app data removes them.', 'Versiunile sunt disponibile doar aici și se pierd dacă ștergi datele locale ale aplicației.')}</p>
    {!current ? <p>{t('Save the profile to create a version.', 'Salvează profilul pentru a crea o versiune.')}</p> :
      <div className="history-grid">
        <div className="versions">
          {versions.map((v, index) => <button key={v.id} onClick={() => setSelected(v.id)} aria-pressed={v.id === current.id}>
            <span>{t('Version', 'Versiunea')} {versions.length - index}</span>
            <time dateTime={v.savedAt}>{new Date(v.savedAt).toLocaleString(locale)}</time>
          </button>)}
        </div>
        <div className="restore">
          <h3>{t('Changes from the saved profile', 'Diferențe față de profilul salvat')}</h3>
          <Differences before={baseline} after={current.profile} />
          {dirty && <p className="warning">{t('You’ll lose unsaved changes.', 'Vei pierde modificările nesalvate.')}</p>}
          <button className="primary" disabled={busy || same} onClick={() => onRestore(current.profile)}>
            <Icon name="history" />{t('Restore version', 'Restaurează versiunea')}
          </button>
        </div>
      </div>}
  </section>;
}
