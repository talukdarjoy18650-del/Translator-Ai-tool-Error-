import type { LanguageConfig, VoiceConfig } from './types.ts';

export const SUPPORTED_VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.mov', '.webm', '.avi'] as const;
export const SUPPORTED_AUDIO_EXTENSIONS = ['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg'] as const;

export const SUPPORTED_LANGUAGES: LanguageConfig[] = [
  { code: 'auto', name: 'Auto-Detect', nativeName: 'Automatic detection', bcp47: 'und', featured: true },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', bcp47: 'hi-IN', featured: true },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', bcp47: 'bn-IN', featured: true },
  { code: 'en', name: 'English', nativeName: 'English', bcp47: 'en-US', featured: true },
  { code: 'es', name: 'Spanish', nativeName: 'Español', bcp47: 'es-ES' },
  { code: 'fr', name: 'French', nativeName: 'Français', bcp47: 'fr-FR' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', bcp47: 'de-DE' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', bcp47: 'pt-BR' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', bcp47: 'ja-JP' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', bcp47: 'ko-KR' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', bcp47: 'ar-SA', rtl: true },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', bcp47: 'ta-IN' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', bcp47: 'te-IN' },
];

export const TARGET_LANGUAGES: LanguageConfig[] = SUPPORTED_LANGUAGES.filter((l) => l.code !== 'auto');

export const VOICE_LIBRARY: VoiceConfig[] = [
  {
    id: 'Kore',
    name: 'Kore',
    gender: 'female',
    style: 'Warm Narrator',
    description: 'Clear, balanced studio voice suited for documentaries, explainers, and natural multilingual dubbing.',
    supportedLanguages: ['hi', 'bn', 'en', 'es', 'fr', 'de', 'pt', 'ja', 'ko', 'ar', 'ta', 'te'],
    defaultEmotion: 'Clear and natural',
  },
  {
    id: 'Puck',
    name: 'Puck',
    gender: 'male',
    style: 'Conversational',
    description: 'Upbeat, expressive male voice ideal for YouTube videos, podcasts, and casual storytelling.',
    supportedLanguages: ['hi', 'bn', 'en', 'es', 'fr', 'de', 'pt', 'ja', 'ko', 'ar', 'ta', 'te'],
    defaultEmotion: 'Engaging and friendly',
  },
  {
    id: 'Charon',
    name: 'Charon',
    gender: 'male',
    style: 'Deep Broadcast',
    description: 'Authoritative baritone with crisp pacing for news, corporate training, and technical narration.',
    supportedLanguages: ['hi', 'bn', 'en', 'es', 'fr', 'de', 'pt', 'ja', 'ko', 'ar', 'ta', 'te'],
    defaultEmotion: 'Steady news anchor',
  },
  {
    id: 'Fenrir',
    name: 'Fenrir',
    gender: 'male',
    style: 'Cinematic',
    description: 'Rich, resonant delivery with strong dynamic presence for trailers, stories, and voiceovers.',
    supportedLanguages: ['hi', 'bn', 'en', 'es', 'fr', 'de', 'pt', 'ja', 'ko', 'ar', 'ta', 'te'],
    defaultEmotion: 'Confident and dramatic',
  },
  {
    id: 'Zephyr',
    name: 'Zephyr',
    gender: 'female',
    style: 'Bright & Crisp',
    description: 'Energetic, modern voice well suited for tutorials, product demos, and short-form social content.',
    supportedLanguages: ['hi', 'bn', 'en', 'es', 'fr', 'de', 'pt', 'ja', 'ko', 'ar', 'ta', 'te'],
    defaultEmotion: 'Bright and articulate',
  },
];

export const EMOTION_PRESETS = [
  'Clear and natural',
  'Warm and conversational',
  'Steady news anchor',
  'Energetic and enthusiastic',
  'Calm documentary narrator',
  'Confident and dramatic',
] as const;

export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB

export function getLanguageByCode(code: string | null | undefined): LanguageConfig {
  if (!code) return SUPPORTED_LANGUAGES[0];
  return (
    SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase() === code.toLowerCase()) || {
      code,
      name: code.toUpperCase(),
      nativeName: code.toUpperCase(),
      bcp47: code,
    }
  );
}

export function getVoiceById(id: string | null | undefined): VoiceConfig {
  return VOICE_LIBRARY.find((v) => v.id === id) || VOICE_LIBRARY[0];
}
