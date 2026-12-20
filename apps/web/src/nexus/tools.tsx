import { t } from './i18n';
import { useEffect, useState } from 'react';
import { Icon } from '../ui';
import { bytes, two, type Notify } from './model';

function Copy({ value, notify }: { value: string; notify: Notify }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const handle = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(handle);
  }, [done]);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setDone(true); }
    catch { notify(t("Copy unavailable. Select the text manually.", "Copierea nu este disponibilă. Selectează textul manual."), true); }
  }
  return <button className="secondary" disabled={!value} onClick={copy}>
    <Icon name={done ? 'check' : 'copy'} />{done ? t("Copied", "Copiat") : t("Copy", "Copiază")}
  </button>;
}

function JsonTool({ notify }: { notify: Notify }) {
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  function format(indent: number) {
    try {
      const value = JSON.parse(text);
      setText(JSON.stringify(value, null, indent));
      setMessage(t("Valid JSON.", "JSON valid."));
    } catch { setMessage(t("Invalid JSON. Check quotes, commas and brackets.", "JSON invalid. Verifică ghilimelele, virgulele și parantezele.")); }
  }
  return <>
    <label>{t("JSON content", "Conținut JSON")}<textarea className="nx-code" spellCheck={false} value={text} placeholder={'{"status":"ok"}'}
      onChange={e => { setText(e.target.value); setMessage(''); }} /></label>
    <div className="actions">
      <button className="primary" disabled={!text} onClick={() => format(2)}>{t("Format", "Formatează")}</button>
      <button className="secondary" disabled={!text} onClick={() => format(0)}>{t("Minify", "Minifică")}</button>
      <Copy value={text} notify={notify} />
    </div>
    {message && <p role="status">{message}</p>}
  </>;
}

function ImageTool() {
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState('webp');
  const [output, setOutput] = useState<{ url: string; size: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => { if (output) URL.revokeObjectURL(output.url); }, [output]);
  async function convert() {
    if (!file) return;
    setBusy(true);
    setOutput(null);
    setError('');
    let image;
    try {
      if (file.size > 32 * 1024 ** 2) throw new Error();
      image = await createImageBitmap(file);
      if (image.width * image.height > 24000000) throw new Error();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error();
      if (format === 'jpeg') {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0,0,canvas.width,canvas.height);
      }
      ctx.drawImage(image, 0, 0);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/' + format, .9));
      if (!blob || blob.type !== 'image/' + format) throw new Error();
      setOutput({ url: URL.createObjectURL(blob), size: blob.size });
    } catch { setError(t("Choose a PNG, JPEG or WebP under 32 MB and 24 megapixels.", "Alege o imagine PNG, JPEG sau WebP de cel mult 32 MB și 24 megapixeli.")); }
    finally { image?.close(); setBusy(false); }
  }
  return <>
    <label>{t("Local image", "Imagine locală")}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
      onChange={e => { setFile(e.target.files?.[0] ?? null); setOutput(null); setError(''); }} /></label>
    <label>{t("Output format", "Format rezultat")}<select value={format} disabled={busy} onChange={e => { setFormat(e.target.value); setOutput(null); }}>
      <option value="webp">WebP</option><option value="png">PNG</option><option value="jpeg">JPEG</option>
    </select></label>
    <p>{t("Conversion preserves dimensions and saves one frame without the original metadata.", "Conversia păstrează dimensiunile imaginii. Rezultatul conține un singur cadru, fără metadatele originale.")}</p>
    <div className="actions">
      <button className="primary" disabled={!file || busy} onClick={convert}>{busy ? t("Converting…", "Se convertește…") : t("Convert", "Convertește")}</button>
      {output && file && <a className="nx-download" href={output.url} download={file.name.replace(/\.[^.]+$/, '') + '-nexus.' + format}>
        {t("Download", "Descarcă")} {format.toUpperCase()} · {bytes(output.size)}
      </a>}
    </div>
    {error && <p role="alert">{error}</p>}
  </>;
}

function Timestamp({ notify }: { notify: Notify }) {
  const [time, setTime] = useState(() => String(Math.floor(Date.now() / 1000)));
  const date = new Date(Number(time) * 1000);
  const valid = time.trim() && Number.isFinite(date.getTime());
  const local = valid ? [date.getFullYear(), two(date.getMonth()+1), two(date.getDate())].join('-') +
    'T' + [two(date.getHours()), two(date.getMinutes()), two(date.getSeconds())].join(':') : '';
  return <>
    <label>{t("Unix (seconds)", "Unix (secunde)")}<input type="number" value={time} onChange={event => setTime(event.target.value)} /></label>
    <label>{t("Local date and time", "Data și ora locală")}<input type="datetime-local" step="1" value={local} onChange={e => {
      const seconds = Date.parse(e.target.value) / 1000;
      setTime(Number.isFinite(seconds) ? String(seconds) : '');
    }} /></label>
    <p>{valid ? date.toISOString() : t("Invalid date.", "Data este invalidă.")}</p>
    <div className="actions">
      <button className="primary" onClick={() => setTime(String(Math.floor(Date.now() / 1000)))}>{t("Now", "Acum")}</button>
      <Copy value={time} notify={notify}/>
    </div>
  </>;
}

export function Tools({ notify }: { notify: Notify }) {
  const [tool, setTool] = useState('JSON');
  const [color, setColor] = useState('#ff8754');
  const [uuid, setUuid] = useState(() => crypto.randomUUID());
  const rgb = 'rgb(' + [1,3,5].map(offset => parseInt(color.slice(offset, offset+2), 16)).join(', ') + ')';
  return <div className="nx-stack">
    <div className="nx-tabs nx-wrap">
      {['JSON', t("Images", "Imagini"), t("Colors", "Culori"), t("Unix time", "Timp Unix"), 'UUID'].map(value =>
        <button key={value} aria-pressed={tool === value} onClick={() => setTool(value)}>{value}</button>)}
    </div>
    <section className="nx-panel nx-stack">
      <h2><Icon name="code" />{tool}</h2>
      {tool === 'JSON' && <JsonTool notify={notify}/>}
      {tool === t("Images", "Imagini") && <ImageTool />}
      {tool === t("Unix time", "Timp Unix") && <Timestamp notify={notify} />}
      {tool === t("Colors", "Culori") && <>
        <label>{t("Choose color", "Alege culoarea")}<input type="color" value={color} onChange={e => setColor(e.target.value)} /></label>
        {[color.toUpperCase(), rgb].map(value => <div key={value} className="row nx-wrap"><code>{value}</code><Copy value={value} notify={notify}/></div>)}
      </>}
      {tool === 'UUID' && <>
        <code>{uuid}</code>
        <div className="actions"><button className="primary" onClick={() => setUuid(crypto.randomUUID())}>{t("Generate UUID v4", "Generează UUID v4")}</button><Copy value={uuid} notify={notify}/></div>
      </>}
    </section>
    <p className="nx-caption">{t("Tools process data locally in this window.", "Uneltele procesează datele în această fereastră.")}</p>
  </div>;
}
