import fs from 'fs';
import { GoogleGenAI } from '@google/genai';
import { getLanguageByCode } from '../src/shared/config.ts';

export const SPEECH_MODEL = 'gemini-3.5-transcribe';
export const TRANSLATION_MODEL = 'gemini-helium';
export const TTS_MODEL = 'gemini-3.8-flash-lite-tts';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Audio transcription and TTS models require v1beta
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

function assertConfigured(): void {
  if (!isGeminiConfigured()) {
    throw new Error(
      'AI service key is not configured. Please add GEMINI_API_KEY in Settings > Secrets and retry.',
    );
  }
}

function formatGeminiError(err: unknown, context: string): Error {
  const message = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(message)) {
    return new Error(
      `${context} failed: Invalid or unauthorized API key. Please check GEMINI_API_KEY in Settings > Secrets.`,
    );
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(message)) {
    return new Error(
      `${context} failed: API quota exceeded. Please wait briefly or upgrade your key in Settings > Secrets.`,
    );
  }
  return new Error(`${context} failed: ${message.slice(0, 240)}`);
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : '';
      if (/API_KEY_INVALID|PERMISSION_DENIED|403|401|400/i.test(msg)) throw err;
      if (i < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 900 * (i + 1)));
      }
    }
  }
  throw lastErr;
}

export interface RawRecognizedSegment {
  start_time: number;
  end_time: number;
  speaker_id: string;
  text: string;
}

/**
 * Step 1: Real speech recognition using Gemini 3.5 Transcribe (`audioAi` on v1beta).
 */
export async function recognizeSpeechFromAudio(audioFilePath: string): Promise<string> {
  assertConfigured();
  const base64Audio = fs.readFileSync(audioFilePath).toString('base64');
  try {
    const interaction = await withRetry(() =>
      audioAi.interactions.create({
        model: SPEECH_MODEL,
        input: [
          {
            type: 'audio',
            data: base64Audio,
            mime_type: 'audio/mp3',
          },
          {
            type: 'text',
            text: 'Transcribe this audio verbatim in its original spoken language. Include punctuation accurately.',
          },
        ],
        store: false,
      }),
    );
    const transcript = (interaction.output_text || '').trim();
    if (!transcript) {
      throw new Error('No spoken words were detected in the audio file.');
    }
    return transcript;
  } catch (err) {
    throw formatGeminiError(err, 'Speech recognition');
  }
}

/**
 * Step 2: Detect spoken language + align transcript into timestamped speaker segments.
 */
export async function detectLanguageAndSegmentTranscript(input: {
  audioFilePath: string;
  rawTranscript: string;
  duration: number;
  sourceLanguageHint: string;
}): Promise<{ detectedLanguage: string; segments: RawRecognizedSegment[] }> {
  assertConfigured();
  const base64Audio = fs.readFileSync(input.audioFilePath).toString('base64');
  const hint =
    input.sourceLanguageHint && input.sourceLanguageHint !== 'auto'
      ? `The user indicated the spoken language may be ${getLanguageByCode(input.sourceLanguageHint).name}.`
      : 'Detect the primary spoken language automatically.';

  try {
    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: TRANSLATION_MODEL,
        input: [
          {
            type: 'audio',
            data: base64Audio,
            mime_type: 'audio/mp3',
          },
          {
            type: 'text',
            text: `You are an expert audio dubbing alignment engine.
${hint}
Total media duration: ${input.duration.toFixed(2)} seconds.
Reference verbatim transcript:
"""
${input.rawTranscript}
"""

Listen carefully to the audio and return a JSON object with:
1. "detectedLanguage": ISO 639-1 lowercase code (e.g. "en", "hi", "bn", "es", "fr", "de", "ja", etc.).
2. "segments": An array of natural spoken sentence segments covering the speech with accurate start_time and end_time (in seconds, strictly between 0 and ${input.duration.toFixed(2)}, non-overlapping), speaker_id ("Speaker 1", "Speaker 2", etc. if multiple voices are heard), and exact original-language text.`,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              detectedLanguage: { type: 'string' },
              segments: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    start_time: { type: 'number' },
                    end_time: { type: 'number' },
                    speaker_id: { type: 'string' },
                    text: { type: 'string' },
                  },
                  required: ['start_time', 'end_time', 'speaker_id', 'text'],
                },
              },
            },
            required: ['detectedLanguage', 'segments'],
          },
        },
        generation_config: { thinking_level: 'low' },
        store: false,
      }),
    );

    const jsonText = (interaction.output_text || '{}').trim();
    const parsed = JSON.parse(jsonText) as {
      detectedLanguage?: string;
      segments?: RawRecognizedSegment[];
    };

    const detected = (parsed.detectedLanguage || input.sourceLanguageHint || 'en').toLowerCase().slice(0, 5);
    const rawSegs = Array.isArray(parsed.segments) ? parsed.segments : [];
    const safeSegs: RawRecognizedSegment[] = rawSegs
      .filter((s) => s && typeof s.text === 'string' && s.text.trim().length > 0)
      .map((s) => ({
        start_time: Math.max(0, Math.min(input.duration, Number(s.start_time) || 0)),
        end_time: Math.max(0.2, Math.min(input.duration, Number(s.end_time) || input.duration)),
        speaker_id: (s.speaker_id || 'Speaker 1').trim(),
        text: s.text.trim(),
      }))
      .sort((a, b) => a.start_time - b.start_time);

    if (safeSegs.length === 0) {
      return {
        detectedLanguage: detected,
        segments: [
          {
            start_time: 0,
            end_time: Math.max(0.5, Number(input.duration.toFixed(2))),
            speaker_id: 'Speaker 1',
            text: input.rawTranscript,
          },
        ],
      };
    }

    // Ensure valid non-negative increasing bounds
    for (let i = 0; i < safeSegs.length; i += 1) {
      if (i > 0 && safeSegs[i].start_time < safeSegs[i - 1].end_time) {
        safeSegs[i].start_time = safeSegs[i - 1].end_time;
      }
      if (safeSegs[i].end_time <= safeSegs[i].start_time) {
        safeSegs[i].end_time = Math.min(input.duration, safeSegs[i].start_time + 1.0);
      }
      safeSegs[i].start_time = Number(safeSegs[i].start_time.toFixed(2));
      safeSegs[i].end_time = Number(safeSegs[i].end_time.toFixed(2));
    }

    return { detectedLanguage: detected, segments: safeSegs };
  } catch (err) {
    throw formatGeminiError(err, 'Language detection and segmentation');
  }
}

/**
 * Step 3: Context-aware natural translation tailored for dubbing timing & native scripts (Hindi, Bengali, etc.).
 */
export async function translateTranscriptSegments(input: {
  sourceLanguage: string;
  targetLanguage: string;
  segments: Array<{ id: string; text: string; duration: number }>;
}): Promise<Record<string, string>> {
  assertConfigured();
  if (input.segments.length === 0) return {};

  const srcLang = getLanguageByCode(input.sourceLanguage);
  const tgtLang = getLanguageByCode(input.targetLanguage);

  try {
    const interaction = await withRetry(() =>
      ai.interactions.create({
        model: TRANSLATION_MODEL,
        input: `You are a professional video dubbing translator specializing in natural, conversational localization from ${srcLang.name} to ${tgtLang.name} (${tgtLang.nativeName}).
Translate each segment into idiomatic, natural spoken ${tgtLang.name} using its native script (for Hindi use Devanagari, for Bengali use Bengali script, etc.).
Keep sentence pacing close to the allotted duration so the dubbed voice sounds synchronized and natural. Do not add notes or transliterations.

Input segments JSON:
${JSON.stringify(
  input.segments.map((s) => ({
    id: s.id,
    duration_sec: Number(s.duration.toFixed(2)),
    text: s.text,
  })),
  null,
  2,
)}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              translations: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    translated_text: { type: 'string' },
                  },
                  required: ['id', 'translated_text'],
                },
              },
            },
            required: ['translations'],
          },
        },
        generation_config: { thinking_level: 'low' },
        store: false,
      }),
    );

    const parsed = JSON.parse((interaction.output_text || '{}').trim()) as {
      translations?: Array<{ id: string; translated_text: string }>;
    };
    const map: Record<string, string> = {};
    for (const item of parsed.translations || []) {
      if (item && item.id && typeof item.translated_text === 'string') {
        map[item.id] = item.translated_text.trim();
      }
    }
    return map;
  } catch (err) {
    throw formatGeminiError(err, 'Text translation');
  }
}

/**
 * Step 4: Real AI voice generation using Gemini 3.8 Flash Lite TTS (`audioAi` on v1beta).
 * Returns complete RIFF WAV Buffer (24kHz, mono, 16-bit PCM).
 */
export async function generateSpeechWav(input: {
  text: string;
  languageCode: string;
  voiceId: string;
  emotion?: string;
}): Promise<Buffer> {
  assertConfigured();
  const cleanText = input.text.trim();
  if (!cleanText) {
    throw new Error('Cannot synthesize empty text.');
  }
  const lang = getLanguageByCode(input.languageCode);
  const style = (input.emotion || 'Clear and natural').trim();

  try {
    const interaction = await withRetry(() =>
      audioAi.interactions.create({
        model: TTS_MODEL,
        input: [
          {
            type: 'text',
            text: cleanText,
            annotations: [
              {
                type: 'speech_metadata',
                style,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: lang.bcp47 === 'und' ? 'en-US' : lang.bcp47,
              voice: input.voiceId || 'Kore',
            },
          ],
        },
        store: false,
      }),
    );

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new Error('Voice synthesis returned no audio data.');
    }
    return Buffer.from(audio.data, 'base64');
  } catch (err) {
    throw formatGeminiError(err, 'AI voice generation');
  }
}
