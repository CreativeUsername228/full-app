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
  demo: boolean;
};

export function Fields({ profile, onChange, calibration, onCalibrate, demo }: FieldsProps) {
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
        <label>Joc<select value={profile.game}
          onChange={e => onChange({ ...profile, game: e.target.value as Profile['game'] })}>
          {games.map(game => <option key={game}>{game}</option>)}
        </select></label>
        <label>Model mouse<input value={profile.mouse_model} placeholder="Opțional"
          onChange={e => onChange({ ...profile, mouse_model: e.target.value })} /></label>
        <label>DPI{numberInput('dpi')}</label>
        <label>Polling rate{numberInput('polling_rate', 'Hz')}</label>
        <label>Sensibilitate{numberInput('sensitivity', manual && settings.mode === 'percent' ? '%' : undefined)}</label>
        <label>Sensibilitate ADS{numberInput('ads_sensitivity')}</label>
      </div>
      {manual && <div className="calibration">
        <h3>Calibrare pentru {profile.game}</h3>
        <p>Introdu valorile măsurate în joc. Rezultatele sunt estimări. {demo ? 'Calibrarea se pierde la ieșire.' : 'Calibrarea rămâne pe acest dispozitiv.'}</p>
        <div className="form-grid">
          <label className="wide">Scara sensibilității<select value={settings.mode}
            onChange={e => onCalibrate({ ...settings, mode: e.target.value as Calibration['mode'] })}>
            <option value="multiplier">Multiplicator direct</option>
            <option value="percent">Procent (0–100)</option>
          </select></label>
          <label>Yaw (°/count la 1)<input type="number" min="0" step="any" value={settings.yaw || ''}
            onChange={e => onCalibrate({ ...settings, yaw: Number(e.target.value) })} /></label>
          <label>Factor de scalare<input type="number" min="0" step="any" value={settings.scale || ''}
            onChange={e => onCalibrate({ ...settings, scale: Number(e.target.value) })} /></label>
        </div>
      </div>}
    </section>
    <section className="setting">
      <h2><Icon name="screen" size={20} />Ecran</h2>
      <div className="form-grid">
        <fieldset><legend>Rezoluție nativă</legend>
          <div className="resolution">{numberInput('native_width')} × {numberInput('native_height')}</div>
        </fieldset>
        <fieldset><legend>Rezoluție în joc</legend>
          <div className="resolution">{numberInput('custom_width')} × {numberInput('custom_height')}</div>
        </fieldset>
        <label>Rată de refresh{numberInput('refresh_rate', 'Hz')}</label>
        <label>Scalare<select value={profile.scaling_mode} onChange={e => onChange({ ...profile, scaling_mode: e.target.value })}>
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
  return <aside className="readout" aria-label="Calcule în timp real">
    <div className="instrument">
      <div className="sensor">
        <img src={mouse} alt="" width="1254" height="1254" />
        <dl>
          <dt>eDPI</dt><dd>{format(edpi)}</dd>
          <dt>cm / 360°{needsCalibration(profile) && ' (est.)'}</dt><dd>{format(distance)}</dd>
        </dl>
      </div>
      <dl className="ratios">
        <div><dt>Raport de aspect</dt><dd>{aspect(w, h)}</dd></div>
        <div><dt>Factor de stretch</dt><dd>{format(ratio)}{ratio && '×'}</dd></div>
      </dl>
      <button className="explain" aria-expanded={explain} onClick={() => setExplain(!explain)}>
        <Icon name="help" size={15} />Cum se calculează?
      </button>
      {explain && <p className="explanation">eDPI este produsul dintre DPI și sensibilitatea brută. Distanța pentru o rotație folosește yaw-ul jocului sau calibrarea manuală. Factorul de stretch compară raportul nativ cu cel din joc.</p>}
    </div>
    <section className="converter">
      <h2><Icon name="convert" size={19} />Conversie</h2>
      {other ? <>
        <label>Profil țintă<select value={other.id} onChange={event => setTarget(event.target.value)}>
          {others.map(p => <option key={p.id} value={p.id}>{p.name} · {p.dpi} DPI</option>)}
        </select></label>
        {converted !== null ?
          <div className="result" role="status"><span>Sensibilitate în {other.game}{(needsCalibration(profile) || needsCalibration(other)) && ' (est.)'}</span>
            <strong>{format(converted, 4)}{needsCalibration(other) && calibrations[other.id]?.mode === 'percent' && '%'}</strong>
          </div> :
          <p role="status">Verifică DPI, sensibilitatea și calibrarea ambelor profiluri.</p>}
      </> : <p>Salvează un al doilea profil pentru a converti sensibilitatea între jocuri.</p>}
    </section>
  </aside>;
}

export function Differences({ before, after }: { before: Profile; after: Profile }) {
  const changes = diff(before, after);
  if (!changes.length) return <p>Valorile sunt identice.</p>;
  return <ul className="differences">
    {changes.map(key => {
      const value = (p: Profile) => key === 'scaling_mode' ? scaling[p[key]] : String(p[key]) || 'Nespecificat';
      return <li key={key}><span>{labels[key]}</span><span>{value(before)}<Icon name="next" size={15} /><strong>{value(after)}</strong></span></li>;
    })}
  </ul>;
}

export function History({ versions, baseline, onRestore, dirty, demo, busy }: {
  versions: Snapshot[]; baseline: Profile; onRestore: (value: Profile) => void;
  dirty: boolean; demo: boolean; busy: boolean;
}) {
  const [selected, setSelected] = useState('');
  const current = versions.find(v => v.id === selected) ?? versions.find(v => diff(baseline, v.profile).length) ?? versions[0];
  const same = current && !diff(baseline, current.profile).length;
  return <section className="history">
    <h2>Istoric local</h2>
    <p>{demo ? 'Versiunile din demonstrație se pierd la ieșire.' : 'Versiunile sunt disponibile doar aici și se pierd dacă ștergi datele locale ale aplicației.'}</p>
    {!current ? <p>Salvează profilul pentru a crea o versiune.</p> :
      <div className="history-grid">
        <div className="versions">
          {versions.map((v, index) => <button key={v.id} onClick={() => setSelected(v.id)} aria-pressed={v.id === current.id}>
            <span>Versiunea {versions.length - index}</span>
            <time dateTime={v.savedAt}>{new Date(v.savedAt).toLocaleString('ro-RO')}</time>
          </button>)}
        </div>
        <div className="restore">
          <h3>Diferențe față de profilul salvat</h3>
          <Differences before={baseline} after={current.profile} />
          {dirty && <p className="warning">Vei pierde modificările nesalvate.</p>}
          <button className="primary" disabled={busy || same} onClick={() => onRestore(current.profile)}>
            <Icon name="history" />Restaurează versiunea
          </button>
        </div>
      </div>}
  </section>;
}
