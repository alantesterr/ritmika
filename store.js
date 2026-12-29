// Всё личное (лайки, пропуски, свои файлы) живёт только на устройстве.
const KEY = 'ritmika:v1', AUDIO = 'ritmika-audio';
const blank = () => ({ device: crypto.randomUUID().slice(0, 8), n: 0, likes: {}, moods: {}, hidden: {}, finds: {}, taste: [], own: [], energy: {}, events: [] });
let state;
try { state = { ...blank(), ...JSON.parse(localStorage.getItem(KEY)) }; } catch { state = blank(); }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { throw new Error('На устройстве кончилось место'); } };
const now = () => Date.now() / 1000;
const json = async f => { const r = await fetch(f); if (!r.ok) throw new Error('Не загрузился ' + f); return r.json(); };
let catalog, recs;

const saved = async () => new Set((await (await caches.open(AUDIO)).keys()).map(r => new URL(r.url).pathname.split('/').pop()));
const base = async () => catalog ??= await json('catalog.json');
// Без фонового скрипта адреса saved/ и own/ не работают: берём ссылку или файл напрямую.
export const ready = () => !!navigator.serviceWorker?.controller;
const direct = new Map();
async function ownUrl(t) {
  if (ready()) return t.file;
  if (!direct.has(t.id)) { const r = await (await caches.open(AUDIO)).match(t.file); direct.set(t.id, r ? URL.createObjectURL(await r.blob()) : t.file); }
  return direct.get(t.id);
}
export async function library() {
  const stats = new Map();
  for (const [, , id, type, ts] of state.events) {
    const s = stats.get(id) || { plays: 0, skips: 0, last: null };
    if (type === 'play') { s.plays++; s.last = Math.max(s.last || 0, ts); } else s.skips++;
    stats.set(id, s);
  }
  const have = await saved();
  const own = await Promise.all(state.own.map(async t => ({ ...t, file: await ownUrl(t) })));
  const all = [...own, ...(await base()).map(t => ({ album: '', genre: '', added: 0, ...t, energy: state.energy[t.id], file: ready() && have.has(t.id) ? `saved/${t.id}` : t.file }))];
  return {
    hidden: all.filter(t => state.hidden[t.id]?.[0]).length, taste: state.taste,
    tracks: all.filter(t => !state.hidden[t.id]?.[0]).map(t => ({ plays: 0, skips: 0, last: null, ...t, ...stats.get(t.id), liked: state.likes[t.id]?.[0] || 0, mood: state.moods[t.id]?.[0] || null })),
    finds: Object.entries(state.finds).filter(([, f]) => f.state === 'want').sort((a, b) => b[1].ts - a[1].ts).map(([id, f]) => ({ id, ...f })),
  };
}
export const event = (id, type, mode) => { state.events.push([state.device, ++state.n, id, type, Math.round(now()), mode]); save(); };
const mark = box => (id, v) => { state[box][id] = [v, now()]; save(); };
export const like = mark('likes'), mood = mark('moods'), hide = mark('hidden');
export const restore = () => { for (const id in state.hidden) state.hidden[id] = [0, now()]; save(); };
export const find = (id, title, artist, st) => { state.finds[id] = { title, artist, state: st, ts: now() }; save(); };

export async function discover() {
  recs ??= await json('recs.json');
  const key = r => `${r.artist}|${r.title}`.toLowerCase(), left = recs.filter(r => !state.finds[key(r)]);
  const some = left.map(r => [Math.random(), r]).sort((a, b) => a[0] - b[0]).slice(0, 6).map(x => x[1]);
  return Promise.all(some.map(async r => {
    const item = { id: key(r), title: r.title, artist: r.artist, cover: '', preview: '' };
    try {
      const d = await json('https://itunes.apple.com/search?media=music&entity=song&limit=5&country=KZ&term=' + encodeURIComponent(`${r.artist} ${r.title}`));
      const hit = d.results.find(x => x.artistName.toLowerCase().includes(r.artist.toLowerCase()));
      if (hit) { item.preview = hit.previewUrl || ''; item.cover = hit.artworkUrl100 || ''; }
    } catch { /* без отрывка карточка всё равно полезна */ }
    return item;
  }));
}

/* Свои файлы */
function tags(buf, name) {
  const [a, ...rest] = name.replace(/\.[^.]+$/, '').split(' - '), out = rest.length ? { artist: a.trim(), title: rest.join(' - ').trim() } : { artist: '', title: a.trim() };
  const v = new DataView(buf), b = new Uint8Array(buf), sync = i => b[i] << 21 | b[i + 1] << 14 | b[i + 2] << 7 | b[i + 3];
  if (buf.byteLength < 20 || b[0] !== 73 || b[1] !== 68 || b[2] !== 51 || b[3] < 3) return out;
  const end = Math.min(buf.byteLength, 10 + sync(6)); let i = 10;
  while (i + 10 < end && b[i]) {
    const id = String.fromCharCode(...b.slice(i, i + 4)), size = b[3] === 4 ? sync(i + 4) : v.getUint32(i + 4), from = i + 10;
    if (!size || from + size > end) break;
    const field = { TIT2: 'title', TPE1: 'artist', TALB: 'album', TCON: 'genre' }[id];
    if (field) { const text = new TextDecoder(['windows-1251', 'utf-16', 'utf-16be', 'utf-8'][b[from]] || 'utf-8').decode(b.slice(from + 1, from + size)).replace(/\0.*$/s, '').trim(); if (text) out[field] = text; }
    i = from + size;
  }
  return out;
}
export async function energyOf(buf) {
  const audio = await new OfflineAudioContext(1, 1, 11025).decodeAudioData(buf), x = audio.getChannelData(0), n = 512;
  let sum = 0, cross = 0, flux = 0, before = 0, frames = 0;
  for (let i = 0; i + n < x.length; i += n) {
    let e = 0; for (let j = i; j < i + n; j++) { e += x[j] * x[j]; if (x[j] >= 0 !== x[j + 1] >= 0) cross++; }
    const rms = Math.sqrt(e / n); sum += rms; flux += Math.max(0, rms - before); before = rms; frames++;
  }
  return { duration: audio.duration, energy: frames ? +((sum + 3 * flux + .25 * cross / n) / frames).toFixed(4) : 0 };
}
export async function addFile(file) {
  const ext = file.name.split('.').pop().toLowerCase(), type = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg' }[ext];
  if (!type) throw new Error(`Формат не поддерживается: ${file.name}`);
  const buf = await file.arrayBuffer(), hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), id = 'own-' + [...hash.slice(0, 8)].map(x => x.toString(16).padStart(2, '0')).join('');
  if (state.own.some(t => t.id === id)) return false;
  const t = { id, file: `own/${id}`, album: '', genre: '', ...tags(buf, file.name), added: now(), size: file.size };
  await (await caches.open(AUDIO)).put(t.file, new Response(file, { headers: { 'Content-Type': type, 'Content-Length': file.size } }));
  try { Object.assign(t, await energyOf(buf)); } catch { throw new Error(`Не удалось прочитать звук: ${file.name}`); }
  state.own.push(t); save(); navigator.storage?.persist?.(); return true;
}

/* Офлайн */
export async function offline() {
  const all = await base(), have = await saved();
  const left = all.filter(t => !have.has(t.id));
  return { left, bytes: left.reduce((a, t) => a + t.duration * 24000, 0) };
}
export async function download(list, step) {
  const cache = await caches.open(AUDIO); navigator.storage?.persist?.();
  for (const [i, t] of list.entries()) { step(i + 1);
    const r = await fetch(t.file, { referrerPolicy: 'no-referrer' });
    if (r.status !== 200) throw new Error(r.status === 429 ? 'Источник просит подождать. Продолжи через пару минут.' : 'Загрузка прервалась, нажми ещё раз');
    const buf = await r.arrayBuffer();
    await cache.put(`saved/${t.id}`, new Response(buf, { headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.byteLength } }));
    try { state.energy[t.id] = (await energyOf(buf)).energy; save(); } catch { /* останется настроение по жанру */ }
    await new Promise(r => setTimeout(r, 1500)); // бережём источник
  }
}

/* Отчёт: один и тот же файл читает Клод и второе устройство */
export async function report() {
  const { tracks, hidden } = await library(), { own, n, device, energy, ...shared } = state;
  return { app: 'ritmika', version: 1, created: new Date().toISOString(), device, hiddenCount: hidden,
    summary: tracks.filter(t => t.plays || t.skips || t.liked).map(({ id, title, artist, kind, plays, skips, liked }) => ({ id, title, artist, kind: kind || 'own', plays, skips, liked })), ...shared };
}
export function merge(d) {
  if (d?.app !== 'ritmika') throw new Error('Это не файл Ритмики');
  for (const box of ['likes', 'moods', 'hidden']) for (const [id, v] of Object.entries(d[box] || {})) if (Array.isArray(v) && (!state[box][id] || state[box][id][1] < v[1])) state[box][id] = v;
  for (const [id, f] of Object.entries(d.finds || {})) if (f && typeof f.title === 'string' && typeof f.artist === 'string' && (!state.finds[id] || state.finds[id].ts < f.ts)) state.finds[id] = { title: f.title, artist: f.artist, state: f.state, ts: +f.ts || 0 };
  const seen = new Set(state.events.map(e => e[0] + e[1]));
  for (const e of d.events || []) if (Array.isArray(e) && ['play', 'skip'].includes(e[3]) && !seen.has(e[0] + e[1])) state.events.push(e);
  const taste = (d.taste || []).filter(a => typeof a?.name === 'string' && Number.isFinite(a.weight)); if (taste.length) state.taste = taste;
  save();
}
