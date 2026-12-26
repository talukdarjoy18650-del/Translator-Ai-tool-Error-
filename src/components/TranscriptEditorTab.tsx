import { useRef, useState } from 'react';
import {
  Check,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import { EMOTION_PRESETS, VOICE_LIBRARY, getLanguageByCode } from '../shared/config';
import { formatTimecode } from '../shared/mediaMath';
import type { ProjectDetail, TranscriptSegment } from '../shared/types';
import { api } from '../lib/api';
import { StatusText } from './StatusText';

export function TranscriptEditorTab({
  detail,
  onTranscriptsChanged,
  onProjectUpdated,
}: {
  detail: ProjectDetail;
  onTranscriptsChanged: (segments: TranscriptSegment[]) => void;
  onProjectUpdated: (next: ProjectDetail) => void;
}) {
  const { project, transcripts } = detail;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [search, setSearch] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [regenId, setRegenId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const speakers = Array.from(new Set(transcripts.map((t) => t.speaker_id || 'Speaker 1')));
  const filtered = transcripts.filter((seg) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      seg.original_text.toLowerCase().includes(q) ||
      seg.translated_text.toLowerCase().includes(q) ||
      seg.speaker_id.toLowerCase().includes(q)
    );
  });

  const handleFieldChange = (segmentId: string, field: keyof TranscriptSegment, value: string | number | null) => {
    const next = transcripts.map((s) =>
      s.id === segmentId ? { ...s, [field]: value } : s,
    );
    onTranscriptsChanged(next);
  };

  const handleSave = async (seg: TranscriptSegment, patch: Record<string, unknown>) => {
    setSavingId(seg.id);
    setError(null);
    try {
      const updated = await api.updateSegment(project.id, seg.id, patch);
      onTranscriptsChanged(transcripts.map((s) => (s.id === seg.id ? updated : s)));
      setSavedId(seg.id);
      window.setTimeout(() => setSavedId((curr) => (curr === seg.id ? null : curr)), 1400);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save segment.');
    } finally {
      setSavingId(null);
    }
  };

  const handleRegenerate = async (seg: TranscriptSegment) => {
    setRegenId(seg.id);
    setError(null);
    try {
      // Save latest text first so synthesis always reflects edits
      await api.updateSegment(project.id, seg.id, {
        original_text: seg.original_text,
        translated_text: seg.translated_text,
        voice_id: seg.voice_id,
        emotion: seg.emotion,
        speed: seg.speed,
        speaker_id: seg.speaker_id,
      });
      const updated = await api.regenerateSegment(project.id, seg.id);
      onTranscriptsChanged(transcripts.map((s) => (s.id === seg.id ? updated : s)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice regeneration failed.');
    } finally {
      setRegenId(null);
    }
  };

  const handlePlaySegment = (seg: TranscriptSegment) => {
    if (playingId === seg.id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(`/api/projects/${project.id}/segments/${seg.id}/audio?t=${Date.now()}`);
    audioRef.current = audio;
    audio.onended = () => setPlayingId(null);
    audio.onerror = () => {
      setPlayingId(null);
      setError('Audio clip is not ready yet. Regenerate this voice segment first.');
    };
    setPlayingId(seg.id);
    void audio.play();
  };

  const handleAddSegment = async () => {
    const lastEnd = transcripts.length > 0 ? transcripts[transcripts.length - 1].end_time : 0;
    try {
      const seg = await api.addSegment(project.id, {
        start_time: lastEnd,
        end_time: Math.min(project.duration || lastEnd + 3, lastEnd + 3),
        original_text: '',
        translated_text: '',
        speaker_id: 'Speaker 1',
      });
      onTranscriptsChanged([...transcripts, seg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add segment.');
    }
  };

  const handleDeleteSegment = async (segmentId: string) => {
    try {
      await api.deleteSegment(project.id, segmentId);
      onTranscriptsChanged(transcripts.filter((s) => s.id !== segmentId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete segment.');
    }
  };

  const handleSpeakerVoice = async (speakerId: string, voiceId: string) => {
    const nextMap = { ...project.speaker_voices, [speakerId]: voiceId };
    const updated = await api.updateProject(project.id, { speaker_voices: nextMap });
    onProjectUpdated(updated);
  };

  const handleSyncAll = async () => {
    setSyncing(true);
    setError(null);
    try {
      await api.syncAudio(project.id);
      const fresh = await api.getProject(project.id);
      onProjectUpdated(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to synchronize audio.');
    } finally {
      setSyncing(false);
    }
  };

  const srcLangName = getLanguageByCode(project.detected_language || project.source_language).name;
  const tgtLangName = getLanguageByCode(project.target_language).name;

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search original or translated text..."
            aria-label="Search transcript"
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-white dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-sm text-slate-900 dark:text-white"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleAddSegment}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-white/[0.12] bg-white dark:bg-white/[0.04] text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-white/[0.08] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Segment
          </button>
          <button
            type="button"
            disabled={syncing || transcripts.length === 0}
            onClick={handleSyncAll}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium whitespace-nowrap disabled:opacity-50"
          >
            {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            {syncing ? 'Syncing...' : 'Re-Sync Audio Track'}
          </button>
        </div>
      </div>

      {/* Speaker Voice Mapping */}
      {speakers.length > 0 && (
        <div className="rounded-xl p-4 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] flex flex-wrap items-center gap-4">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Speaker Voice Assignment:
          </span>
          {speakers.map((speaker) => (
            <label key={speaker} className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
              <span className="font-medium">{speaker}</span>
              <select
                value={project.speaker_voices[speaker] || project.default_voice_id}
                onChange={(e) => handleSpeakerVoice(speaker, e.target.value)}
                className="px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-xs"
              >
                {VOICE_LIBRARY.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.gender})
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Side-by-Side Segments */}
      {transcripts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.12] p-12 text-center space-y-2">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            No transcript segments yet
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Once speech recognition and translation finish, editable timestamped sentences will appear here side by side.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((seg, idx) => (
            <article
              key={seg.id}
              className="rounded-xl bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] p-5 space-y-4"
            >
              {/* Segment Meta Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-white/[0.06]">
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                    #{idx + 1}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatTimecode(seg.start_time)} → {formatTimecode(seg.end_time)}
                  </span>
                  <span>·</span>
                  <input
                    type="text"
                    aria-label={`Speaker for segment ${idx + 1}`}
                    value={seg.speaker_id}
                    onChange={(e) => handleFieldChange(seg.id, 'speaker_id', e.target.value)}
                    onBlur={() => handleSave(seg, { speaker_id: seg.speaker_id })}
                    className="w-24 bg-transparent text-xs font-medium text-slate-700 dark:text-slate-300 border-b border-transparent focus:border-indigo-500 focus:outline-none"
                  />
                  <span>·</span>
                  <StatusText status={seg.audio_status} className="text-xs" />
                  {savingId === seg.id && <span className="text-indigo-500">Saving...</span>}
                  {savedId === seg.id && (
                    <span className="inline-flex items-center gap-1 text-emerald-500">
                      <Check className="w-3 h-3" />
                      Saved
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <select
                    aria-label={`Voice override for segment ${idx + 1}`}
                    value={seg.voice_id || project.speaker_voices[seg.speaker_id] || project.default_voice_id}
                    onChange={(e) => {
                      handleFieldChange(seg.id, 'voice_id', e.target.value);
                      void handleSave(seg, { voice_id: e.target.value });
                    }}
                    className="px-2 py-1 rounded-md bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-xs"
                  >
                    {VOICE_LIBRARY.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`Emotion override for segment ${idx + 1}`}
                    value={seg.emotion || project.voice_emotion}
                    onChange={(e) => {
                      handleFieldChange(seg.id, 'emotion', e.target.value);
                      void handleSave(seg, { emotion: e.target.value });
                    }}
                    className="hidden sm:block px-2 py-1 rounded-md bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-xs max-w-[140px]"
                  >
                    {EMOTION_PRESETS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                  {seg.audio_file_path && (
                    <button
                      type="button"
                      onClick={() => handlePlaySegment(seg)}
                      aria-label={playingId === seg.id ? 'Stop segment audio' : 'Play segment audio'}
                      className="p-1.5 rounded-md border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                    >
                      {playingId === seg.id ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={regenId === seg.id}
                    onClick={() => handleRegenerate(seg)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium whitespace-nowrap disabled:opacity-60"
                  >
                    {regenId === seg.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                    {regenId === seg.id ? 'Generating...' : 'Regenerate Voice'}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete segment ${idx + 1}`}
                    onClick={() => handleDeleteSegment(seg.id)}
                    className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Side-by-side Original vs Translated Text */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Original ({srcLangName})
                  </span>
                  <textarea
                    rows={2}
                    value={seg.original_text}
                    onChange={(e) => handleFieldChange(seg.id, 'original_text', e.target.value)}
                    onBlur={() => handleSave(seg, { original_text: seg.original_text })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.08] text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-indigo-600 dark:text-indigo-300">
                    Translated ({tgtLangName})
                  </span>
                  <textarea
                    rows={2}
                    value={seg.translated_text}
                    onChange={(e) => handleFieldChange(seg.id, 'translated_text', e.target.value)}
                    onBlur={() => handleSave(seg, { translated_text: seg.translated_text })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-indigo-200 dark:border-indigo-500/25 text-sm text-slate-900 dark:text-white leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </label>
              </div>

              {seg.error_message && (
                <p className="text-xs text-rose-600 dark:text-rose-400">{seg.error_message}</p>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
