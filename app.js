import { LANGS } from './langs.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const v = $('#video'), a = $('#dub');
const state = { file: null, audio: null, asr: null, segsEn: null, segs: [], lang: 'es', model: 'base', dubUrl: null, wav: null, busy: false, exporting: false };

// ---------- worker RPC ----------
const worker = new Worker('worker.js', { type: 'module' });
const pending = new Map();
let nextId = 0;
worker.onmessage = ({ data }) => {
  if (data.type === 'progress') return setStage(data.stage, data.pct, data.msg);
  const p = pending.get(data.id);
  pending.delete(data.id);
  data.error ? p?.rej(new Error(data.error)) : p?.res(data.result);
};
const call = (type, args = {}, transfer = []) =>
  new Promise((res, rej) => { const id = ++nextId; pending.set(id, { res, rej }); worker.postMessage({ id, type, ...args }, transfer); });

// ---------- progress UI ----------
const ORDER = ['transcribe', 'translate', 'voice', 'mix'];
function setStage(stage, pct = 0, msg = '', em = '') {
  const at = ORDER.indexOf(stage);
  $$('#steps li').forEach((li, i) => {
    li.className = i < at ? 'done' : i === at ? 'active' : '';
    if (i === at) li.querySelector('em').textContent = em;
  });
  $('#barfill').style.width = Math.max(2, pct) + '%';
  if (msg) $('#status').textContent = msg;
}
const finishSteps = () => { $$('#steps li').forEach((li) => (li.className = 'done')); $('#barfill').style.width = '100%'; };

// ---------- setup ----------
(async () => {
  const ad = await navigator.gpu?.requestAdapter().catch(() => null);
  const b = $('#gpuBadge');
  b.textContent = ad ? 'WebGPU ready' : 'WebGPU unavailable · using CPU (slower)';
  b.classList.toggle('ok', !!ad);
})();

$('#langs').innerHTML = Object.entries(LANGS)
  .map(([k, l]) => `<button class="chip${k === state.lang ? ' on' : ''}" data-l="${k}">${l.name}</button>`).join('');
$('#langs').onclick = (e) => {
  const c = e.target.closest('.chip'); if (!c) return;
  state.lang = c.dataset.l;
  $$('.chip').forEach((x) => x.classList.toggle('on', x === c));
};
$('#models').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.model = b.dataset.m;
  $$('#models button').forEach((x) => x.classList.toggle('on', x === b));
};

// ---------- file intake ----------
const drop = $('#drop');
['dragover', 'dragenter'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => { e.preventDefault(); load(e.dataTransfer.files[0]); });
$('#file').onchange = (e) => load(e.target.files[0]);

function load(file) {
  if (!file) return;
  Object.assign(state, { file, audio: null, asr: null, segsEn: null, segs: [], wav: null });
  if (state.dubUrl) URL.revokeObjectURL(state.dubUrl);
  state.dubUrl = null; a.removeAttribute('src');
  v.src = URL.createObjectURL(file);
  $('#fname').textContent = file.name;
  $('#hero').hidden = true; $('#studio').hidden = false;
  $('#lines').innerHTML = '<p class="muted empty">Your dubbed script appears here. Edit any line, then hit “Re-voice edits”.</p>';
  ['#revoice', '#dlAudio', '#dlVideo'].forEach((s) => ($(s).disabled = true));
  $('[data-mode=dub]').disabled = true;
  setMode('orig');
}

async function decode(file) {
  const buf = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await file.arrayBuffer());
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += d[i] / buf.numberOfChannels;
  }
  return out;
}

// ---------- pipeline ----------
$('#go').onclick = () => run(true);
$('#revoice').onclick = () => run(false);

async function run(full) {
  if (state.busy) return;
  state.busy = true; $('#go').disabled = true; $('#revoice').disabled = true;
  try {
    if (full) {
      setStage('transcribe', 0, 'Decoding audio…');
      state.audio ??= await decode(state.file);
      if (state.asr !== state.model) {
        const copy = state.audio.slice();
        state.segsEn = await call('transcribe', { audio: copy, model: state.model }, [copy.buffer]);
        state.asr = state.model;
      }
      if (!state.segsEn.length) throw new Error('No speech found in this video.');
      setStage('translate', 0, 'Translating…');
      const texts = await call('translate', { texts: state.segsEn.map((s) => s.text), lang: state.lang });
      state.segs = state.segsEn.map((s, i) => ({ ...s, en: s.text, text: texts[i], dirty: true, audio: null }));
      renderLines();
    }
    await voiceAll();
    setStage('mix', 50, 'Mixing and syncing…');
    await mix();
    finishSteps();
    $('#status').textContent = 'Done. Toggle “Dubbed” above, edit lines, or export.';
  } catch (e) {
    console.error(e);
    $('#status').textContent = '⚠ ' + e.message;
  } finally {
    state.busy = false; $('#go').disabled = false;
  }
}

async function voiceAll() {
  const todo = state.segs.filter((s) => s.dirty);
  for (const [i, s] of todo.entries()) {
    setStage('voice', (i / todo.length) * 100, `Voicing line ${i + 1}/${todo.length}…`, `${i + 1}/${todo.length}`);
    if (s.text.trim()) {
      const r = await call('tts', { text: s.text, lang: state.lang });
      Object.assign(s, { audio: r.audio, sr: r.sr });
    } else s.audio = null;
    s.dirty = false;
  }
  $$('.line.dirty').forEach((l) => l.classList.remove('dirty'));
}

async function mix() {
  const SR = 24000, dur = v.duration || state.audio.length / 16000;
  const ctx = new OfflineAudioContext(1, Math.ceil(dur * SR) + SR, SR);
  state.segs.forEach((s, i) => {
    if (!s.audio) return;
    const b = ctx.createBuffer(1, s.audio.length, s.sr);
    b.copyToChannel(s.audio, 0);
    const src = ctx.createBufferSource();
    src.buffer = b;
    const slot = (state.segs[i + 1]?.start ?? dur) - s.start;
    // shortcut: speed-up capped at 1.4x; longer lines overlap the next one. Upgrade: shorten the translation instead.
    src.playbackRate.value = Math.min(1.4, Math.max(1, s.audio.length / s.sr / Math.max(slot, 0.1)));
    src.connect(ctx.destination);
    src.start(s.start);
  });
  state.wav = toWav(await ctx.startRendering());
  if (state.dubUrl) URL.revokeObjectURL(state.dubUrl);
  state.dubUrl = URL.createObjectURL(state.wav);
  a.src = state.dubUrl;
  ['#dlAudio', '#dlVideo'].forEach((s) => ($(s).disabled = false));
  $('[data-mode=dub]').disabled = false;
  setMode('dub');
}

function toWav(buf) {
  const d = buf.getChannelData(0), out = new DataView(new ArrayBuffer(44 + d.length * 2));
  const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); out.setUint32(4, 36 + d.length * 2, true); str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, buf.sampleRate, true); out.setUint32(28, buf.sampleRate * 2, true);
  out.setUint16(32, 2, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, d.length * 2, true);
  d.forEach((x, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  return new Blob([out], { type: 'audio/wav' });
}

// ---------- script panel ----------
const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function renderLines() {
  const box = $('#lines');
  box.innerHTML = '';
  state.segs.forEach((s, i) => {
    const el = document.createElement('div');
    el.className = 'line dirty';
    el.innerHTML = `<time>${fmt(s.start)}</time><div><textarea rows="1"></textarea><small></small></div>`;
    el.querySelector('textarea').value = s.text;
    el.querySelector('small').textContent = s.en;
    el.querySelector('time').onclick = () => { v.currentTime = s.start; };
    el.querySelector('textarea').oninput = (e) => {
      s.text = e.target.value; s.dirty = true;
      el.classList.add('dirty'); $('#revoice').disabled = false;
    };
    box.append(el);
  });
}
let cur = -1;
function highlight(t) {
  const i = state.segs.findLastIndex((s) => s.start <= t);
  if (i === cur) return;
  cur = i;
  $$('.line').forEach((l, j) => l.classList.toggle('now', j === i));
}

// ---------- preview sync ----------
function setMode(m) {
  v.muted = m === 'dub'; a.muted = m !== 'dub';
  $$('#mix button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
}
$('#mix').onclick = (e) => { const b = e.target.closest('button'); if (b && !b.disabled) setMode(b.dataset.mode); };
v.addEventListener('play', () => { if (state.dubUrl && !state.exporting) { a.currentTime = v.currentTime; a.play(); } });
v.addEventListener('pause', () => a.pause());
v.addEventListener('seeking', () => { if (state.dubUrl) a.currentTime = v.currentTime; });
v.addEventListener('ratechange', () => { a.playbackRate = v.playbackRate; });
v.addEventListener('timeupdate', () => {
  if (state.dubUrl && !state.exporting && Math.abs(a.currentTime - v.currentTime) > 0.25) a.currentTime = v.currentTime;
  highlight(v.currentTime);
});

// ---------- export ----------
const save = (blob, name) => { const l = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name }); l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 5000); };
const base = () => state.file.name.replace(/\.[^.]+$/, '') + `.${state.lang}`;
$('#dlAudio').onclick = () => save(state.wav, base() + '.wav');

// Records the playing video + dubbed track in real time (no ffmpeg needed). Length = video length.
$('#dlVideo').onclick = async () => {
  state.exporting = true; $('#dlVideo').disabled = true;
  const wasMuted = v.muted; a.pause(); v.muted = true;
  try {
    const ac = new AudioContext(), dest = ac.createMediaStreamDestination(), src = ac.createBufferSource();
    src.buffer = await ac.decodeAudioData(await state.wav.arrayBuffer());
    src.connect(dest);
    const stream = new MediaStream([...v.captureStream().getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
    const rec = new MediaRecorder(stream, { mimeType }), chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const stopped = new Promise((r) => (rec.onstop = r));
    v.currentTime = 0;
    await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
    $('#status').textContent = 'Recording the dubbed video in real time — keep this tab open…';
    rec.start(); src.start(); await v.play();
    await new Promise((r) => v.addEventListener('ended', r, { once: true }));
    rec.stop(); await stopped; ac.close();
    save(new Blob(chunks, { type: 'video/webm' }), base() + '.webm');
    $('#status').textContent = 'Exported.';
  } catch (e) {
    $('#status').textContent = '⚠ Export failed: ' + e.message;
  } finally {
    state.exporting = false; v.muted = wasMuted; $('#dlVideo').disabled = false;
  }
};
