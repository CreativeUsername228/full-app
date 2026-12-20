import { useRef, useState } from 'react';
import { Icon, Modal } from '../ui';
import { localDay, type Notify, type Personal } from './model';
import { additions, decodeBackup, encodeBackup, limit, merge } from './backup';

type Props = { data: Personal; update: (next: Personal) => void; notify: Notify };

export function Transfer({ data, update, notify }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const [extra, setExtra] = useState<Personal | null>(null);
  const [reading, setReading] = useState(false);
  function download() {
    const blob = new Blob([encodeBackup(data)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'NEXUS-personal-' + localDay(new Date()) + '.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  async function read(file: File) {
    if (file.size > limit) return notify('Copia depășește limita de 4 MB.', true);
    setReading(true);
    try {
      const incoming = decodeBackup(await file.text());
      const items = additions(data, incoming);
      if (!items.tasks.length && !items.notes.length && !items.favorites.length) {
        notify('Copia nu conține elemente noi.');
        return;
      }
      if (new Blob([encodeBackup(merge(data, items))]).size > limit) {
        notify('Datele combinate depășesc limita de 4 MB.', true);
        return;
      }
      setExtra(items);
    } catch { notify('Alege o copie personală JSON creată de NEXUS.', true); }
    finally { setReading(false); }
  }
  return <section className="nx-panel nx-stack">
    <h2><Icon name="convert" />Transfer între dispozitive</h2>
    <p>Salvează o copie a sarcinilor, notițelor și favoritelor. O poți deschide pe web sau în aplicația Windows. Fișierul JSON este lizibil, așa că păstrează-l într-un loc privat.</p>
    <div className="actions">
      <button className="secondary" onClick={download}><Icon name="tray" />Descarcă o copie</button>
      <button className="secondary" disabled={reading} onClick={() => picker.current?.click()}><Icon name="folder" />Importă o copie</button>
      <input className="nx-picker" ref={picker} type="file" accept="application/json,.json" aria-label="Copie personală JSON"
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void read(file);
        }} />
    </div>
    {extra && <Modal title="Adaugi datele din copie?" onClose={() => setExtra(null)}>
      <p>{extra.tasks.length} sarcini · {extra.notes.length} notițe · {extra.favorites.length} linkuri</p>
      <p>Se adaugă doar elementele cu identificator nou. Cele existente rămân neschimbate.</p>
      <div className="actions end">
        <button className="secondary" onClick={() => setExtra(null)}>Anulează</button>
        <button className="primary" onClick={() => { update(merge(data, extra)); setExtra(null); notify('Am adăugat elementele noi.'); }}>Adaugă în NEXUS</button>
      </div>
    </Modal>}
  </section>;
}
