export type Clip = { id: string; text: string; pinned: boolean };
export const historyLimit = 20;

// New or repeated copies move to the front. Pinned entries survive eviction.
export function capture(items: Clip[], text: string, id: string) {
  if (!text.trim()) return items;
  const existing = items.find(item => item.text === text);
  const next = [existing ?? { id, text, pinned: false }, ...items.filter(item => item !== existing)];
  if (next.length > historyLimit) {
    for (let index = next.length - 1; index >= 0; index--) {
      if (!next[index].pinned) {
        next.splice(index, 1);
        break;
      }
    }
  }
  return next;
}

export type Track = {
  title: string; artist: string; duration: number; position: number;
  rate: number; playing: boolean; cover: string | null;
};

export function playhead(track: Track, elapsed: number) {
  const position = track.position + (track.playing ? Math.max(0, elapsed) * track.rate : 0);
  return Math.max(0, Math.min(track.duration, position));
}
