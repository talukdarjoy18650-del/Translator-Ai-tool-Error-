import { useRef, useState } from 'react';
import { AlertCircle, Check, Loader2, Play, Square, Volume2 } from 'lucide-react';
import { EMOTION_PRESETS, TARGET_LANGUAGES, VOICE_LIBRARY } from '../shared/config';
import type { UserSettings } from '../shared/types';
import { api } from '../lib/api';

const SAMPLE_LINES: Record<string, string> = {
  en: 'Welcome to VocaDub Studio. Natural multilingual dubbing makes every story sound native.',
  hi: 'नमस्ते, वोकाडब स्टूडियो में आपका स्वागत है। अब हर भाषा में आपकी आवाज़ बिल्कुल स्वाभाविक लगेगी।',
  bn: 'হ্যালো, ভোকডাব স্টুডিওতে আপনাকে স্বাগতম। এখন প্রতিটি ভাষায় আপনার কণ্ঠস্বর স্বাভাবিক শোনাবে।',
};

export function VoiceStudioView({
  settings,
  onSaveDefaultVoice,
}: {
  settings: UserSettings | null;
  onSaveDefaultVoice: (voiceId: string, speed: number, emotion: string) => Promise<void>;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [genderFilter, setGenderFilter] = useState<'all' | 'female' | 'male'>('all');
  const [languageCode, setLanguageCode] = useState(settings?.default_target_language || 'hi');
  const [emotion, setEmotion] = useState(settings?.default_voice_emotion || EMOTION_PRESETS[0]);
  const [speed, setSpeed] = useState(settings?.default_voice_speed || 1.0);
  const [sampleText, setSampleText] = useState(SAMPLE_LINES[settings?.default_target_language || 'hi'] || SAMPLE_LINES.en);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [savedVoiceId, setSavedVoiceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const voices = VOICE_LIBRARY.filter((v) => genderFilter === 'all' || v.gender === genderFilter);

  const handleStop = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlayingId(null);
  };

  const handlePreview = async (voiceId: string) => {
    if (playingId === voiceId) {
      handleStop();
      return;
    }
    handleStop();
    setLoadingId(voiceId);
    setError(null);
    try {
      const url = await api.previewVoice({
        text: sampleText,
        voiceId,
        languageCode,
        emotion,
      });
      const audio = new Audio(url);
      audio.playbackRate = speed;
      audioRef.current = audio;
      audio.onended = () => {
        setPlayingId(null);
        URL.revokeObjectURL(url);
      };
      audio.onerror = () => {
        setPlayingId(null);
        URL.revokeObjectURL(url);
      };
      setPlayingId(voiceId);
      await audio.play();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice preview failed.');
      setPlayingId(null);
    } finally {
      setLoadingId(null);
    }
  };

  const handleSetDefault = async (voiceId: string) => {
    await onSaveDefaultVoice(voiceId, speed, emotion);
    setSavedVoiceId(voiceId);
    window.setTimeout(() => setSavedVoiceId(null), 1800);
  };

  return (
    <div className="space-y-8">
      {/* Banner */}
      <section className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-white/[0.08] bg-[#12161F]">
        <img
          src="/src/assets/images/voice_studio_banner_1798286164721.jpg"
          alt="Studio broadcast condenser microphone"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-40"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B0D12]/95 via-[#0B0D12]/75 to-transparent" />
        <div className="relative p-6 md:p-8 max-w-2xl space-y-2">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            AI Voice Studio
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Audition studio-grade multilingual voices in Hindi, Bengali, English, and more. Adjust delivery emotion and playback speed before assigning voices to speakers.
          </p>
        </div>
      </section>

      {/* Audition Workbench */}
      <section className="rounded-2xl p-6 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Preview Language</span>
            <select
              value={languageCode}
              onChange={(e) => {
                const code = e.target.value;
                setLanguageCode(code);
                if (SAMPLE_LINES[code]) setSampleText(SAMPLE_LINES[code]);
              }}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white"
            >
              {TARGET_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Emotion / Style</span>
            <select
              value={emotion}
              onChange={(e) => setEmotion(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white"
            >
              {EMOTION_PRESETS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Speaking Speed ({speed.toFixed(2)}x)
            </span>
            <input
              type="range"
              min={0.75}
              max={1.45}
              step={0.05}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="w-full mt-2 accent-indigo-500"
            />
          </label>
        </div>

        <label className="space-y-1.5 block">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Sample Script</span>
          <textarea
            rows={2}
            value={sampleText}
            onChange={(e) => setSampleText(e.target.value)}
            maxLength={500}
            className="w-full px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </label>

        {error && (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-200">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {/* Filter & Voice Grid */}
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          Available Studio Voices
        </h2>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-white/[0.05]">
          {(['all', 'female', 'male'] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGenderFilter(g)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors ${
                genderFilter === g
                  ? 'bg-white dark:bg-[#181D29] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {g === 'all' ? 'All Voices' : g === 'female' ? 'Female' : 'Male'}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {voices.map((voice) => {
          const isDefault = settings?.default_voice_id === voice.id;
          const isPlaying = playingId === voice.id;
          const isLoading = loadingId === voice.id;
          return (
            <div
              key={voice.id}
              className="rounded-xl p-5 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] flex flex-col justify-between gap-5"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      {voice.name}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                      {voice.style} · {voice.gender} · Multilingual
                    </p>
                  </div>
                  <Volume2 className="w-4 h-4 text-slate-400 shrink-0 mt-1" aria-hidden="true" />
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {voice.description}
                </p>
              </div>

              <div className="flex items-center gap-2 pt-3 border-t border-slate-200 dark:border-white/[0.06]">
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => handlePreview(voice.id)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  {isLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : isPlaying ? (
                    <Square className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  {isLoading ? 'Generating...' : isPlaying ? 'Stop' : 'Preview'}
                </button>
                <button
                  type="button"
                  onClick={() => handleSetDefault(voice.id)}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isDefault || savedVoiceId === voice.id
                      ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {(isDefault || savedVoiceId === voice.id) && <Check className="w-3.5 h-3.5" />}
                  {savedVoiceId === voice.id ? 'Saved' : isDefault ? 'Default' : 'Set Default'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
