export type CallbackResult = { type: 'ignore' } | { type: 'error' } | { type: 'code'; code: string };

export function parseDesktopCallback(value: string): CallbackResult {
  let url: URL;
  try { url = new URL(value); } catch { return {type:'ignore'}; }
  if (url.protocol !== 'gearvault:' || url.hostname !== 'auth' || url.pathname !== '/callback' || url.username || url.password || url.port) return {type:'ignore'};
  if (url.searchParams.has('error') || url.searchParams.has('error_code')) return {type:'error'};
  const codes = url.searchParams.getAll('code');
  if (codes.length !== 1 || !codes[0]) return {type:'error'};
  return {type:'code',code:codes[0]};
}
