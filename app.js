import * as db from './store.js';
const $ = id => document.getElementById(id);
const audio = $('audio'), preview = $('preview'), main = $('main');
const ICON = {
  play: 'M7 4l13 8-13 8z', pause: 'M7 4h3v16H7zM14 4h3v16h-3z', next: 'M5 5l10 7-10 7zM19 5v14', prev: 'M19 5L9 12l10 7zM5 5v14',
  heart: 'M12 20S3 14.5 3 8.7C3 5.5 5.4 4 7.6 4 9.6 4 11.200 5.200 12 7c.8-1.800 2.400-3 4.400-3C18.600 4 21 5.500 21 8.700 21 14.500 12 20 12 20z',
  down: 'M5 9l7 7 7-7', close: 'M6 6l12 12M18 6L6 18',
};
const MODES = {
  mine: ['Мой поток', 'всё, что тебе заходит', '#ff9b6a'],
  high: ['Бодрое', 'быстрое и громкое', '#ff6f61'],
  mid: ['Ровное', 'фоном в дорогу', '#e8c468'],
  low: ['Спокойное', 'тихое и мягкое', '#6fcfc0'],
  focus: ['Для работы', 'без слов, пиано, эмбиент', '#83b4f2'],
  liked: ['Любимое', 'только с сердечком', '#f28ab2'],
  forgotten: ['Забытое', 'давно не включал', '#b9a5e8'],
  random: ['Случайное', 'вообще без логики', '#c5d2c9'],
};
const INSTRUMENTAL = /instrumental|piano|ambient|classical|soundtrack|score|orchestra|инструментал|пиано|классика|эмбиент/i;
const S = { tracks: [], taste: [], finds: [], view: 'flow', mode: 'mine', hidden: 0, left: null, saving: '', q: '', sort: 'added', found: null, loading: false,
  now: null, list: null, back: [], heard: 0, counted: false, lastTime: 0, seeking: false };

const icon = name => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICON[name]); s.append(p); return s;
};
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k.startsWith('--')) e.style.setProperty(k, v);
    else if (k === 'class') e.className = v;
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.filter(k => k != null)); return e;
}
const clock = s => Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00';
const count = (n, one, few, many) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many}`;
let toastTimer;
const toast = t => { $('toast').textContent = t; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').textContent = '', 4000); };

const attempt = async fn => { try { return await fn(); } catch (e) { toast(e instanceof TypeError ? 'Нет связи с интернетом' : e.message); } };

const HUES = { focus: 215, house: 14, electro: 172 };
function art(node, t) {
  let h = 0; for (const c of t.artist || t.title) h = (h * 31 + c.codePointAt(0)) % 360;
  node.style.setProperty('--hue', t.kind ? HUES[t.kind] + h % 40 : h);
  node.replaceChildren((t.artist || t.title || '?')[0].toUpperCase());
  if (t.cover) { const img = new Image(); img.alt = ''; img.src = t.cover; node.replaceChildren(img); }
  return node;
}

/* ---------- Подбор ---------- */
// Энергия сравнивается внутри твоей медиатеки: «спокойное» значит спокойнее остального у тебя.
function rankEnergy() {
  const known = S.tracks.filter(t => t.energy != null).sort((a, b) => a.energy - b.energy);
  for (const t of S.tracks) t.rank = null;
  known.forEach((t, i) => t.rank = known.length > 1 ? i / (known.length - 1) : .5);
}
const moodOf = t => t.mood || (t.rank == null ? { focus: 'low', house: 'high', electro: 'mid' }[t.kind] || null : t.rank > .66 ? 'high' : t.rank < .34 ? 'low' : 'mid');
const isFocus = t => t.kind === 'focus' || INSTRUMENTAL.test(`${t.title} ${t.album} ${t.genre}`);
function pool(mode) {
  const all = S.tracks;
  if (['high', 'mid', 'low'].includes(mode)) return all.filter(t => moodOf(t) === mode);
  if (mode === 'focus') return all.filter(isFocus);
  if (mode === 'liked') return all.filter(t => t.liked);
  if (mode === 'forgotten') return all.filter(t => !t.last || Date.now() / 1000 - t.last > 14 * 86400);
  return all;
}
function artistScores() {
  const m = new Map(S.taste.map(a => [a.name.toLowerCase(), a.weight]));
  for (const t of S.tracks) { const k = t.artist.toLowerCase(); m.set(k, (m.get(k) || 0) + 2 * t.liked + t.plays * .5 - t.skips * .7); }
  return m;
}
function pick(mode) {
  let c = pool(mode);
  const recent = new Set([S.now?.id, ...S.back.slice(-Math.min(15, Math.floor(c.length / 2))).map(t => t.id)]);
  const fresh = c.filter(t => !recent.has(t.id));
  if (fresh.length) c = fresh;
  if (!c.length) return null;
  if (mode === 'random') return c[Math.floor(Math.random() * c.length)];
  const scores = artistScores(), now = Date.now() / 1000;
  const w = c.map(t => {
    let x = 1 + 1.5 * t.liked + Math.min(2, t.plays * .2) + Math.max(-.6, Math.min(2, (scores.get(t.artist.toLowerCase()) || 0) * .15));
    x *= .6 ** Math.min(5, Math.max(0, t.skips - t.plays * .5));
    if (t.last && now - t.last < 21600) x *= .3;
    if (S.now && t.artist && t.artist === S.now.artist) x *= .25;
    return Math.max(.02, x);
  });
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  return c[w.findIndex(x => (r -= x) <= 0)] || c.at(-1);
}

/* ---------- Воспроизведение ---------- */
function record(type) {
  if (S.counted || !S.now) return;
  S.counted = true;
  if (type === 'play') { S.now.plays++; S.now.last = Date.now() / 1000; } else S.now.skips++;
  attempt(() => db.event(S.now.id, type, S.list ? 'list' : S.mode));
}
function start(t, remember = true) {
  if (S.now && remember) S.back.push(S.now);
  S.now = t; S.heard = 0; S.counted = false; S.lastTime = 0;
  preview.pause(); audio.src = t.file;
  audio.play().catch(e => { if (e.name === 'NotSupportedError') toast(navigator.onLine ? 'Этот файл не воспроизводится' : 'Этот трек не сохранён для офлайна'); });
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album, artwork: [{ src: new URL('icon.png', location).href, sizes: '512x512', type: 'image/png' }] });
  $('bar').hidden = false; paintNow(); markCurrent();
}
function next(manual) {
  if (manual && S.now && S.heard < (audio.duration || 60) / 2) record('skip');
  if (S.list) {
    const i = S.list.findIndex(t => t.id === S.now?.id);
    if (S.list[i + 1]) return start(S.list[i + 1]);
    S.list = null; // список кончился: дальше поток
  }
  const t = pick(S.mode) || pick('mine');
  if (t) start(t);
}
function prev() {
  if (audio.currentTime > 4 || !S.back.length) { audio.currentTime = 0; return; }
  start(S.back.pop(), false);
}
const toggle = () => audio.paused ? audio.play().catch(() => {}) : audio.pause();
function startMode(mode) {
  S.mode = mode; S.list = null;
  const t = pick(mode);
  if (t) start(t); else toast(S.tracks.length ? 'Для этого режима пока нет подходящих треков' : 'Сначала добавь музыку');
  render();
}
function like(t) {
  t.liked = t.liked ? 0 : 1; attempt(() => db.like(t.id, t.liked)); paintNow();
  if (S.view === 'library') render();
}
const heart = (b, on) => { b.classList.toggle('liked', !!on); b.setAttribute('aria-pressed', !!on); };
function paintNow() {
  const t = S.now; if (!t) return;
  for (const p of ['bar', 'now']) { $(p + '-title').textContent = t.title; $(p + '-artist').textContent = t.artist || 'Неизвестный исполнитель'; heart($(p + '-like'), t.liked); }
  if (S.artFor !== t.id) { art($('bar-art'), t); art($('now-art'), t); S.artFor = t.id; }
  $('mood').value = t.mood || '';
  $('credit').replaceChildren(...(t.license ? [`${t.credit || t.artist}, `, el('a', { href: t.licenseUrl, target: '_blank', rel: 'noreferrer' }, t.license), ', ', el('a', { href: t.source, target: '_blank', rel: 'noreferrer' }, 'источник')] : []));
}
function paintState() {
  document.body.classList.toggle('playing', !audio.paused);
  document.querySelectorAll('#bar-play,#now-play').forEach(b => { b.replaceChildren(icon(audio.paused ? 'play' : 'pause')); b.setAttribute('aria-label', audio.paused ? 'Играть' : 'Пауза'); });
  const f = $('flow-play'); if (f) f.textContent = !audio.paused && !S.list ? 'Пауза' : 'Включить';
}
const markCurrent = () => document.querySelectorAll('.track[data-id]').forEach(b => b.classList.toggle('on', b.dataset.id === S.now?.id));
audio.addEventListener('play', paintState); audio.addEventListener('pause', paintState);
audio.addEventListener('ended', () => { record('play'); next(false); });
audio.addEventListener('timeupdate', () => {
  const d = audio.currentTime - S.lastTime; if (d > 0 && d < 2) S.heard += d; S.lastTime = audio.currentTime;
  if (audio.duration && S.heard > audio.duration * .7) record('play');
  const part = audio.duration ? audio.currentTime / audio.duration : 0;
  $('bar-progress').style.width = part * 100 + '%';
  if (!S.seeking) { $('seek').value = part * 1000; $('t-now').textContent = clock(audio.currentTime); }
  $('t-all').textContent = clock(audio.duration);
});
$('seek').addEventListener('input', e => { S.seeking = true; $('t-now').textContent = clock(e.target.value / 1000 * audio.duration); });
$('seek').addEventListener('change', e => { if (audio.duration) audio.currentTime = e.target.value / 1000 * audio.duration; S.seeking = false; });
for (const [id, name, fn] of [['bar-next', 'next', () => next(true)], ['next', 'next', () => next(true)], ['prev', 'prev', prev], ['close', 'down', () => $('now').close()],
  ['bar-like', 'heart', () => like(S.now)], ['now-like', 'heart', () => like(S.now)], ['bar-play', 'play', toggle], ['now-play', 'play', toggle]]) {
  $(id).append(icon(name)); $(id).addEventListener('click', fn);
}
$('open').addEventListener('click', () => $('now').showModal());
$('mood').addEventListener('change', e => { S.now.mood = e.target.value || null; attempt(() => db.mood(S.now.id, e.target.value)); });
if ('mediaSession' in navigator) for (const [a, f] of [['play', () => audio.play()], ['pause', () => audio.pause()], ['nexttrack', () => next(true)], ['previoustrack', prev], ['seekto', d => audio.currentTime = d.seekTime]]) try { navigator.mediaSession.setActionHandler(a, f); } catch {}
document.addEventListener('keydown', e => { if (e.code === 'Space' && S.now && !e.target.closest('button,input,select,a')) { e.preventDefault(); toggle(); } });

/* ---------- Экраны ---------- */
const addButton = () => el('button', { class: 'primary', onclick: () => $('files').click() }, 'Добавить музыку');
const empty = () => el('div', { class: 'empty' }, el('p', {}, el('b', {}, 'Здесь пока нет музыки. ')), el('p', { class: 'dim' }, 'Перетащи файлы в окно или выбери их кнопкой. Подойдут MP3, M4A, FLAC и WAV.'), addButton());
const search = (artist, title) => 'https://music.yandex.kz/search?text=' + encodeURIComponent(`${artist} ${title}`);

function flow() {
  const [name, hint, color] = MODES[S.mode];
  const bars = Array.from({ length: 34 }, (_, i) => el('i', { '--h': Math.round(22 + 68 * Math.abs(Math.sin(i * .55) * Math.cos(i * .21 + 1))), '--d': `${.45 + (i * 7 % 11) / 14}s` }));
  const go = () => S.now && !S.list && !audio.paused ? audio.pause() : S.now && !S.list ? audio.play() : startMode(S.mode);
  return [el('h1', {}, name), el('p', { class: 'dim' }, hint),
    el('div', { class: 'beat', '--mood': color, 'aria-hidden': 'true' }, ...bars),
    S.tracks.length ? el('button', { class: 'primary', id: 'flow-play', onclick: go }, 'Включить') : empty(),
    el('div', { class: 'moods' }, ...Object.entries(MODES).map(([k, [n, , c]]) => el('button', { '--c': c, 'aria-pressed': k === S.mode, onclick: () => startMode(k) }, el('b', {}, n), el('small', {}, count(pool(k).length, 'трек', 'трека', 'треков')))))];
}
const sorts = { added: ['Сначала новые', (a, b) => b.added - a.added], title: ['По названию', (a, b) => a.title.localeCompare(b.title)], artist: ['По исполнителю', (a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title)], plays: ['Чаще слушаю', (a, b) => b.plays - a.plays], skips: ['Чаще пропускаю', (a, b) => b.skips - a.skips] };
function trackList() {
  const q = S.q.toLowerCase(), list = S.tracks.filter(t => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)).sort(sorts[S.sort][1]);
  if (!list.length) return el('p', { class: 'dim' }, 'Ничего не нашлось.');
  return el('ul', { class: 'list' }, ...list.map(t => {
    const h = el('button', { class: 'icon', 'aria-label': `Нравится: ${t.title}`, onclick: () => like(t) }, icon('heart')); heart(h, t.liked);
    return el('li', {}, el('button', { class: 'track', 'data-id': t.id, onclick: () => { S.list = list; start(t); } }, art(el('span', { class: 'art' }), t), el('span', { class: 'names' }, el('b', {}, t.title), el('small', {}, t.artist || 'Неизвестный исполнитель'))), el('span', { class: 'time' }, clock(t.duration)), h);
  }));
}
const mb = n => `${Math.round(n / 1e6)} МБ`;
function offlineBox() {
  if (!S.left || !db.ready()) return null;
  if (S.saving) return el('p', { id: 'saving' }, S.saving);
  if (!S.left.left.length) return el('p', { class: 'dim' }, 'Вся подборка сохранена и играет без интернета.');
  return el('button', { class: 'plain', onclick: saveAll }, `Сохранить для офлайна, около ${mb(S.left.bytes)}`);
}
async function saveAll() {
  const list = S.left.left, say = t => { S.saving = t; const n = $('saving'); if (n) n.textContent = t; };
  S.saving = 'Сохраняю…'; render();
  await attempt(() => db.download(list, i => say(`Сохраняю ${i} из ${list.length}. Не закрывай страницу.`)));
  S.saving = ''; S.left = await db.offline(); await load();
}
function library() {
  if (!S.tracks.length) return [el('h1', {}, 'Музыка'), empty()];
  const box = el('div', {}, trackList()), redraw = () => { box.replaceChildren(trackList()); markCurrent(); };
  return [el('h1', {}, 'Музыка'), el('p', { class: 'dim' }, count(S.tracks.length, 'трек', 'трека', 'треков')), offlineBox(),
    el('div', { class: 'tools' }, el('input', { type: 'search', placeholder: 'Найти в своей музыке', 'aria-label': 'Найти в своей музыке', value: S.q, oninput: e => { S.q = e.target.value; redraw(); } }),
      el('select', { 'aria-label': 'Порядок', onchange: e => { S.sort = e.target.value; redraw(); } }, ...Object.entries(sorts).map(([k, [n]]) => el('option', { value: k, selected: k === S.sort ? '' : null }, n))), addButton()), box];
}
async function find() {
  S.loading = true; render();
  await attempt(async () => { S.found = { items: await db.discover() }; });
  S.loading = false; if (S.view === 'discover') render();
}
async function decide(t, state) {
  attempt(() => db.find(t.id, t.title, t.artist, state));
  preview.pause();
  if (S.found) S.found.items = S.found.items.filter(x => x.id !== t.id);
  S.finds = S.finds.filter(x => x.id !== t.id); if (state === 'want') S.finds.unshift({ ...t });
  render();
}
function listen(t, button) {
  if (!preview.paused && preview.dataset.id === t.id) return preview.pause();
  audio.pause(); preview.src = t.preview; preview.dataset.id = t.id;
  preview.play().catch(() => toast('Отрывок не открылся'));
  preview.onpause = () => button.replaceChildren(icon('play')); button.replaceChildren(icon('pause'));
}
function discover() {
  const card = t => { const p = t.preview ? el('button', { class: 'icon main', 'aria-label': `Отрывок: ${t.title}` }, icon('play')) : null; p?.addEventListener('click', () => listen(t, p));
    return el('li', {}, art(el('span', { class: 'art' }), t), el('span', { class: 'names' }, el('b', {}, t.title), el('small', {}, t.artist)), p, el('button', { class: 'link', onclick: () => decide(t, 'want') }, 'Хочу'), el('button', { class: 'icon', 'aria-label': `Не моё: ${t.title}`, onclick: () => decide(t, 'no') }, icon('close'))); };
  return [el('h1', {}, 'Новое'), el('p', { class: 'dim' }, 'Похожие исполнители по твоему вкусу. Послушай отрывок и отложи то, что зашло.'),
    el('button', { class: 'primary', onclick: find, disabled: S.loading ? '' : null }, S.loading ? 'Подбираю…' : S.found ? 'Подобрать ещё' : 'Подобрать'),
    S.found && (S.found.items.length ? el('ul', { class: 'list' }, ...S.found.items.map(card)) : el('p', { class: 'dim' }, 'В этот раз пусто. Попробуй ещё раз.')),
    el('h2', {}, `Хочу в коллекцию: ${S.finds.length}`),
    S.finds.length ? el('ul', { class: 'list' }, ...S.finds.map(t => el('li', {}, art(el('span', { class: 'art' }), t), el('span', { class: 'names' }, el('b', {}, t.title), el('small', {}, t.artist)), el('a', { class: 'link', href: search(t.artist, t.title), target: '_blank', rel: 'noreferrer' }, 'Послушать'), el('button', { class: 'link', onclick: () => decide(t, 'done') }, 'Уже есть')))) : el('p', { class: 'dim' }, 'Нажми «Хочу» у трека, и он появится здесь.')];
}
function taste() {
  const m = new Map();
  for (const a of S.taste) m.set(a.name, a.weight);
  for (const t of S.tracks) if (t.artist) m.set(t.artist, (m.get(t.artist) || 0) + 2 * t.liked + t.plays - t.skips);
  const top = [...m].filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 12), max = top[0]?.[1] || 1;
  const sum = k => S.tracks.reduce((a, t) => a + t[k], 0), skipped = S.tracks.filter(t => t.skips > t.plays).sort((a, b) => b.skips - a.skips).slice(0, 8);
  return [el('h1', {}, 'Мой вкус'), el('p', {}, `Дослушано: ${sum('plays')}. Пропущено: ${sum('skips')}. С сердечком: ${S.tracks.filter(t => t.liked).length}.`),
    el('h2', {}, 'Ближе всего'), top.length ? el('dl', { class: 'rank' }, ...top.flatMap(([n, v]) => [el('dt', {}, n), el('dd', { '--w': Math.max(4, v / max * 100) })])) : el('p', { class: 'dim' }, 'Послушай несколько треков, и здесь появится картина.'),
    el('h2', {}, 'Чаще пропускаешь'), skipped.length ? el('ul', { class: 'list' }, ...skipped.map(t => el('li', {}, el('span', { class: 'names' }, el('b', {}, t.title), el('small', {}, `${t.artist}, ${count(t.skips, 'пропуск', 'пропуска', 'пропусков')}`)), el('button', { class: 'link', onclick: () => { db.hide(t.id, 1); load(); } }, 'Убрать')))) : el('p', { class: 'dim' }, 'Пока ничего. Такие треки поток будет включать реже.'),
    S.hidden ? el('button', { class: 'plain', onclick: () => { db.restore(); load(); } }, `Вернуть убранное: ${S.hidden}`) : null,
    el('h2', {}, 'Отчёт'), el('p', { class: 'dim' }, 'В файле лайки, прослушивания и пропуски. Пришли его Клоду для разбора или загрузи на втором устройстве, чтобы объединить историю.'),
    el('div', { class: 'row-actions' }, el('button', { class: 'primary', onclick: sendReport }, 'Сохранить отчёт'), el('button', { class: 'plain', onclick: () => $('profile').click() }, 'Загрузить файл'))];
}
const VIEWS = { flow, library, discover, taste };
function render() {
  main.replaceChildren(...VIEWS[S.view]().filter(Boolean));
  document.querySelectorAll('nav button').forEach(b => b.dataset.view === S.view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  paintState(); markCurrent();
}
$('nav').addEventListener('click', e => { const v = e.target.dataset.view; if (v) { preview.pause(); S.view = v; render(); scrollTo(0, 0); main.focus({ preventScroll: true }); } });

/* ---------- Данные ---------- */
async function sendReport() {
  await attempt(async () => {
    const name = `ritmika-${new Date().toISOString().slice(0, 10)}.json`, file = new File([JSON.stringify(await db.report(), null, 1)], name, { type: 'application/json' });
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') throw e; });
    const url = URL.createObjectURL(file); el('a', { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
  });
}
$('profile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  await attempt(async () => { let d; try { d = JSON.parse(await f.text()); } catch { throw new Error('Файл не читается'); } db.merge(d); await load(); toast('Данные объединены'); });
});
async function load() {
  const d = await db.library(), old = new Map(S.tracks.map(t => [t.id, t]));
  S.tracks = d.tracks.map(t => Object.assign(old.get(t.id) || {}, t)); S.taste = d.taste; S.finds = d.finds; S.hidden = d.hidden; rankEnergy(); render();
}
async function upload(files) {
  let ok = 0, dup = 0;
  for (const [i, f] of [...files].entries()) { toast(`Добавляю ${i + 1} из ${files.length}`); const r = await attempt(() => db.addFile(f)); if (r) ok++; else if (r === false) dup++; }
  await attempt(load);
  if (ok || dup) toast(`Добавлено: ${ok}` + (dup ? `, уже было: ${dup}` : ''));
}
$('files').addEventListener('change', async e => { await upload(e.target.files); e.target.value = ''; });
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('drag'); if (e.dataTransfer.files.length) upload(e.dataTransfer.files); });

navigator.serviceWorker?.addEventListener('controllerchange', () => load().catch(() => {}));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('Офлайн недоступен', e));
load().then(async () => { S.left = await db.offline(); if (S.view === 'library') render(); })
  .catch(e => main.replaceChildren(el('h1', {}, 'Не загрузилось'), el('p', {}, navigator.onLine ? e.message : 'Нет интернета, а плеер ещё не сохранён на устройстве.')));
