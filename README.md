# Dubly

Dub any video into another language **entirely in your browser**. No upload, no account, no per-minute fees.

**Live:** https://ahpah-dev.github.io/dubly/

Pipeline (all local, via [Transformers.js](https://huggingface.co/docs/transformers.js)):

1. **Whisper** (WebGPU, WASM fallback) transcribes and translates any spoken language to English with timestamps.
2. **OPUS-MT** translates English to the target language.
3. **MMS-TTS** speaks each line; lines are time-fitted (up to 1.4x) and mixed into a dub track.

Edit any line in the script panel and hit *Re-voice edits*. Export the dub as WAV, or record the dubbed video as WebM.

Needs a Chromium browser with WebGPU for fast transcription. Models (~150–400 MB) download on first use, then are cached.

## Limits
- Stock voices only; the original speaker's voice is not cloned.
- English or MMS-TTS languages only as targets (es, fr, de, pt, ro, ru, ar, vi).
- Video export records in real time. Long lines that don't fit their slot overlap the next line.

## Run locally
```
python -m http.server 8765
```
No build step.
