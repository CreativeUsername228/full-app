import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { t } from './i18n';
import { latencyStats, validHost, type Notify } from './model';
import { ToolButton } from './personal';
import { useStored } from './storage';

type Target = { host: string; name: string };
type Reading = { samples: (number | null)[]; error?: string };
function parseTargets(raw: unknown): Target[] {
  if (!Array.isArray(raw) || raw.length > 6 || raw.some(item =>
    !item || !validHost(item.host) || typeof item.name !== 'string')) throw new Error();
  return raw;
}

function Monitor({ host, name, interval, remove }: Target & { interval: number; remove: () => void }) {
  const [{ samples, error }, setReading] = useState<Reading>({ samples: [] });
  const [cycle, refresh] = useState(0);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let stopped = false;
    let timeout: number;
    async function measure() {
      if (!document.hidden) {
        setPending(true);
        try {
          const sample = await invoke<number | null>('ping_host', { host });
          if (!stopped) setReading(previous => ({ samples: [...previous.samples.slice(-19), sample] }));
        } catch (reason) {
          if (!stopped) setReading(prev => ({ ...prev, error: reason === 'dns' ?
            t('No IPv4 address', 'Adresă IPv4 indisponibilă') : t('ICMP unavailable', 'ICMP indisponibil') }));
        } finally { if (!stopped) setPending(false); }
      }
      if (!stopped && interval) timeout = window.setTimeout(measure, interval * 1000);
    }
    if (interval || cycle) void measure();
    else setPending(false);
    return () => { stopped = true; window.clearTimeout(timeout); };
  }, [cycle, interval, host]);
  const { last, loss, peak, average } = latencyStats(samples);
  return <div className="nx-server">
    <div><strong>{name || host}</strong>{name && <small>{host}</small>}</div>
    <div className="nx-graph" aria-hidden="true">{samples.map((ms, i) =>
      <i key={i} className={ms === null ? 'lost' : ''} style={{ height: (ms === null ? 100 : Math.max(10, ms * 100 / peak)) + '%' }}/>)}</div>
    <div>
      <strong>{error || (last === undefined ? pending ? t('Testing…', 'Verific…') : '—' :
        last === null ? t('No reply', 'Fără răspuns') : last + ' ms')}</strong>
      {!!samples.length && <small>{average !== null && average + t(' ms avg · ', ' ms medie · ')}
        {loss}% {t('loss', 'pierderi')} · {samples.length} {t('sent', 'trimise')}</small>}
    </div>
    <div className="actions">
      <ToolButton icon="repeat" label={t('Ping again', 'Repetă ping') + ' · ' + host} onClick={() => refresh(c => c + 1)} disabled={pending}/>
      <ToolButton icon="close" label={t('Remove', 'Elimină') + ' · ' + host} onClick={remove}/>
    </div>
  </div>;
}

export function Latency({ namespace, notify }: { namespace: string; notify: Notify }) {
  const [targets, setTargets] = useStored<Target[]>(namespace + 'servers', [], notify, parseTargets);
  const [interval, setIntervalSeconds] = useStored(namespace + 'pingEvery', 10, notify,
    v => typeof v === 'number' && [0,5,10,30,60].includes(v) ? v : 10);
  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const address = host.trim().toLowerCase();
  const duplicate = targets.some(item => item.host === address);
  return <div className="nx-stack">
    <div className="row nx-wrap">
      <p>{t('IPv4 ping · last 20 probes. Some hosts block ICMP.', 'Ping IPv4 · ultimele 20 de probe. Unele servere blochează ICMP.')}</p>
      <select className="nx-frequency" aria-label={t('Ping interval', 'Interval ping')} value={interval}
        onChange={e => setIntervalSeconds(Number(e.target.value))}>
        <option value={0}>{t('Manual', 'Manual')}</option>
        {[5,10,30,60].map(n => <option key={n} value={n}>{t('Every ', 'La fiecare ')}{n} s</option>)}
      </select>
    </div>
    {targets.map(target => <Monitor key={target.host} {...target} interval={interval}
      remove={() => setTargets(targets.filter(item => item.host !== target.host))}/>)}
    {targets.length < 6 && <form className="nx-source" onSubmit={e => {
      e.preventDefault();
      if (validHost(address) && !duplicate) {
        setTargets([...targets, { name: name.trim(), host: address }]); setHost(''); setName('');
      }
    }}>
      <label>{t('Server or IPv4', 'Server sau IPv4')}<input required maxLength={253} value={host} placeholder="example.org" onChange={e => setHost(e.target.value)}/></label>
      <label>{t('Label (optional)', 'Etichetă (opțional)')}<input maxLength={40} value={name} onChange={e => setName(e.target.value)}/></label>
      <button className="secondary" disabled={!validHost(address) || duplicate}>{t('Add server', 'Adaugă server')}</button>
    </form>}
    {duplicate && <p role="status">{t('Server already added.', 'Server deja adăugat.')}</p>}
    {address && !validHost(address) && <p role="status">{t('Enter a host without a protocol or port.', 'Introdu adresa fără protocol sau port.')}</p>}
  </div>;
}
