// Target languages: opus-mt (en -> X) for text, MMS-TTS for voice. All verified to exist on the HF Hub.
export const LANGS = {
  en: { name: 'English',    tts: 'eng' },
  es: { name: 'Spanish',    mt: 'es', tts: 'spa' },
  fr: { name: 'French',     mt: 'fr', tts: 'fra' },
  de: { name: 'German',     mt: 'de', tts: 'deu' },
  pt: { name: 'Portuguese', mt: 'ROMANCE', tag: '>>pt<< ', tts: 'por' },
  ro: { name: 'Romanian',   mt: 'ROMANCE', tag: '>>ro<< ', tts: 'ron' },
  ru: { name: 'Russian',    mt: 'ru', tts: 'rus' },
  ar: { name: 'Arabic',     mt: 'ar', tts: 'ara' },
  vi: { name: 'Vietnamese', mt: 'vi', tts: 'vie' },
};
