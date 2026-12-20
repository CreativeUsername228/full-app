import { t } from './i18n';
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
    if (file.size > limit) return notify(t("The backup exceeds 4 MB.", "Copia depășește limita de 4 MB."), true);
    setReading(true);
    try {
      const incoming = decodeBackup(await file.text());
      const items = additions(data, incoming);
      if (!items.tasks.length && !items.notes.length && !items.favorites.length) {
        notify(t("No new items in this backup.", "Copia nu conține elemente noi."));
        return;
      }
      if (new Blob([encodeBackup(merge(data, items))]).size > limit) {
        notify(t("The combined data exceeds 4 MB.", "Datele combinate depășesc limita de 4 MB."), true);
        return;
      }
      setExtra(items);
    } catch { notify(t("Choose a personal JSON backup created by NEXUS.", "Alege o copie personală JSON creată de NEXUS."), true); }
    finally { setReading(false); }
  }
  return <section className="nx-panel nx-stack">
    <h2><Icon name="convert" />{t("Transfer between devices", "Transfer între dispozitive")}</h2>
    <p>{t("Back up tasks, notes and favorites for the web or Windows app. Keep the readable JSON file private.", "Salvează o copie a sarcinilor, notițelor și favoritelor. O poți deschide pe web sau în aplicația Windows. Fișierul JSON este lizibil, așa că păstrează-l într-un loc privat.")}</p>
    <div className="actions">
      <button className="secondary" onClick={download}><Icon name="tray" />{t("Download backup", "Descarcă o copie")}</button>
      <button className="secondary" disabled={reading} onClick={() => picker.current?.click()}><Icon name="folder" />{t("Import backup", "Importă o copie")}</button>
      <input className="nx-picker" ref={picker} type="file" accept="application/json,.json" aria-label={t("Personal JSON backup", "Copie personală JSON")}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void read(file);
        }} />
    </div>
    {extra && <Modal title={t("Import items from backup?", "Adaugi datele din copie?")} onClose={() => setExtra(null)}>
      <p>{extra.tasks.length} {t("tasks ·", "sarcini ·")} {extra.notes.length} {t("notes ·", "notițe ·")} {extra.favorites.length} {t("links", "linkuri")}</p>
      <p>{t("Only items with new IDs will be added. Existing items will stay unchanged.", "Se adaugă doar elementele cu identificator nou. Cele existente rămân neschimbate.")}</p>
      <div className="actions end">
        <button className="secondary" onClick={() => setExtra(null)}>{t("Cancel", "Anulează")}</button>
        <button className="primary" onClick={() => { update(merge(data, extra)); setExtra(null); notify(t("New items added.", "Am adăugat elementele noi.")); }}>{t("Add to NEXUS", "Adaugă în NEXUS")}</button>
      </div>
    </Modal>}
  </section>;
}
