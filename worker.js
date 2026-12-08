import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
import { LANGS } from './langs.js';

const hasGPU = !!self.navigator?.gpu;
const cache = new Map();

// Load once per key. Tries WebGPU first (if asked), falls back to WASM int8.
function load(key, task, model, stage, gpuOpts) {
  if (!cache.has(key)) {
    const progress_callback = (p) => {
      if (p.status === 'progress') {
        postMessage({ type: 'progress', stage, pct: p.progress, msg: `${model.split('/').pop()} · ${p.file.split('/').pop()}` });
      }
    };
    cache.set(key, (async () => {
      if (gpuOpts && hasGPU) {
        try { return await pipeline(task, model, { ...gpuOpts, progress_callback }); }
        catch (e) { console.warn('WebGPU failed, falling back to WASM', e); }
      }
      return pipeline(task, model, { dtype: 'q8', progress_callback });
    })());
  }
  return cache.get(key);
}

const handlers = {
  async info() {
    return { webgpu: hasGPU };
  },

  // Any language in -> English text with timestamps (Whisper "translate" task).
  async transcribe({ audio, model }) {
    const asr = await load('asr-' + model, 'automatic-speech-recognition', `onnx-community/whisper-${model}`, 'transcribe',
      { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } });
    const dur = audio.length / 16000;
    const out = await asr(audio, { task: 'translate', return_timestamps: true, chunk_length_s: 30, stride_length_s: 5 });
    return out.chunks
      .map((c) => ({ start: c.timestamp[0] ?? 0, end: c.timestamp[1] ?? dur, text: c.text.trim() }))
      .filter((s) => s.text.length > 1);
  },

  // English -> target language.
  async translate({ texts, lang }) {
    const L = LANGS[lang];
    if (!L.mt) return texts;
    const tr = await load('mt-' + L.mt, 'translation', `Xenova/opus-mt-en-${L.mt}`, 'translate');
    const out = [];
    for (const t of texts) {
      out.push((await tr((L.tag || '') + t))[0].translation_text);
      postMessage({ type: 'progress', stage: 'translate', pct: (out.length / texts.length) * 100, msg: `${out.length}/${texts.length} lines` });
    }
    return out;
  },

  async tts({ text, lang }) {
    const synth = await load('tts-' + lang, 'text-to-speech', `Xenova/mms-tts-${LANGS[lang].tts}`, 'voice');
    const r = await synth(text);
    return { audio: r.audio, sr: r.sampling_rate };
  },
};

self.onmessage = async ({ data: { id, type, ...args } }) => {
  try {
    const result = await handlers[type](args);
    postMessage({ id, result }, result?.audio ? [result.audio.buffer] : []);
  } catch (e) {
    postMessage({ id, error: String(e?.message || e) });
  }
};
