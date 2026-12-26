import { useEffect, useRef, useState } from 'react';
import {
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { VOICE_LIBRARY } from '../shared/config';
import { formatTimecode } from '../shared/mediaMath';
import type { ProjectDetail, TranscriptSegment } from '../shared/types';
import { api } from '../lib/api';

function WaveformCanvas({
  peaks,
  color,
  height = 40,
}: {
  peaks: number[];
  color: string;
  height?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    ctx.clearRect(0, 0, width, height);
    const data = peaks && peaks.length > 0 ? peaks : Array.from({ length: 80 }, () => 0.08);
    const barW = width / data.length;
    ctx.fillStyle = color;

    for (let i = 0; i < data.length; i += 1) {
      const amp = Math.max(0.05, Math.min(1, data[i]));
      const h = amp * (height - 6);
      const y = (height - h) / 2;
      ctx.fillRect(i * barW, y, Math.max(1, barW - 1.5), h);
    }
  }, [peaks, color, height]);

  return (
    <canvas
      ref={canvasRef}
      width={1200}
      height={height}
      className="w-full h-full block pointer-events-none"
    />
  );
}

export function TimelineEditorTab({
  detail,
  onTranscriptsChanged,
  onProjectUpdated,
}: {
  detail: ProjectDetail;
  onTranscriptsChanged: (segments: TranscriptSegment[]) => void;
  onProjectUpdated: (next: ProjectDetail) => void;
}) {
  const { project, transcripts } = detail;
  const duration = Math.max(1, project.duration || 10);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const origAudioRef = useRef<HTMLAudioElement | null>(null);
  const dubAudioRef = useRef<HTMLAudioElement | null>(null);
  const trackContainerRef = useRef<HTMLDivElement | null>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [compareMode, setCompareMode] = useState<'translated' | 'original' | 'dual'>('translated');
  const [muteOriginal, setMuteOriginal] = useState(true);
  const [origVolume, setOrigVolume] = useState(0.25);
  const [dubVolume, setDubVolume] = useState(1.0);
  const [selectedId, setSelectedId] = useState<string | null>(transcripts[0]?.id || null);
  const [syncing, setSyncing] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const selectedSeg = transcripts.find((s) => s.id === selectedId) || null;
  const hasTranslatedAudio = project.waveform_translated.length > 0;

  // Keep media volume/mute synchronized
  useEffect(() => {
    const v = videoRef.current;
    const orig = origAudioRef.current;
    const dub = dubAudioRef.current;

    const effectiveOrigVol =
      compareMode === 'original' ? origVolume || 0.85 : compareMode === 'dual' && !muteOriginal ? origVolume : 0;
    const effectiveDubVol = compareMode === 'original' ? 0 : dubVolume;

    if (v) {
      v.muted = effectiveOrigVol === 0;
      v.volume = Math.max(0, Math.min(1, effectiveOrigVol));
    }
    if (orig) {
      orig.muted = effectiveOrigVol === 0;
      orig.volume = Math.max(0, Math.min(1, effectiveOrigVol));
    }
    if (dub) {
      dub.muted = effectiveDubVol === 0;
      dub.volume = Math.max(0, Math.min(1, effectiveDubVol));
    }
  }, [compareMode, muteOriginal, origVolume, dubVolume]);

  const seekTo = (t: number) => {
    const clamped = Math.max(0, Math.min(duration, t));
    setCurrentTime(clamped);
    if (videoRef.current) videoRef.current.currentTime = clamped;
    if (origAudioRef.current) origAudioRef.current.currentTime = clamped;
    if (dubAudioRef.current) dubAudioRef.current.currentTime = clamped;
  };

  const togglePlay = async () => {
    const primary = project.media_type === 'video' ? videoRef.current : origAudioRef.current;
    const dub = dubAudioRef.current;

    if (playing) {
      primary?.pause();
      dub?.pause();
      setPlaying(false);
      return;
    }

    if (currentTime >= duration - 0.1) seekTo(0);
    setPlaying(true);
    try {
      await Promise.allSettled([
        primary ? primary.play() : Promise.resolve(),
        dub && hasTranslatedAudio ? dub.play() : Promise.resolve(),
      ]);
    } catch {
      setPlaying(false);
    }
  };

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekTo(ratio * duration);
  };

  const updateSelectedTiming = async (start: number, end: number) => {
    if (!selectedSeg) return;
    const safeStart = Number(Math.max(0, Math.min(duration - 0.3, start)).toFixed(2));
    const safeEnd = Number(Math.max(safeStart + 0.3, Math.min(duration, end)).toFixed(2));
    const next = transcripts.map((s) =>
      s.id === selectedSeg.id ? { ...s, start_time: safeStart, end_time: safeEnd } : s,
    );
    onTranscriptsChanged(next);
    const updated = await api.updateSegment(project.id, selectedSeg.id, {
      start_time: safeStart,
      end_time: safeEnd,
    });
    onTranscriptsChanged(transcripts.map((s) => (s.id === selectedSeg.id ? updated : s)));
  };

  const handleResync = async () => {
    setSyncing(true);
    setStatusMessage(null);
    try {
      await api.syncAudio(project.id);
      const fresh = await api.getProject(project.id);
      onProjectUpdated(fresh);
      if (dubAudioRef.current) {
        dubAudioRef.current.load();
      }
      setStatusMessage('Translated audio re-synchronized to timeline.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleRegenSelected = async () => {
    if (!selectedSeg) return;
    setRegenBusy(true);
    setStatusMessage(null);
    try {
      const updated = await api.regenerateSegment(project.id, selectedSeg.id);
      onTranscriptsChanged(transcripts.map((s) => (s.id === selectedSeg.id ? updated : s)));
      await handleResync();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Regeneration failed.');
    } finally {
      setRegenBusy(false);
    }
  };

  const playheadPct = Math.max(0, Math.min(100, (currentTime / duration) * 100));
  const timelineWidthPct = Math.max(100, Math.round(zoom * 100));

  // Time ruler ticks
  const tickCount = Math.min(12, Math.max(4, Math.round(6 * zoom)));
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => (duration / tickCount) * i);

  // Active caption preview
  const activeCaption = transcripts.find((s) => currentTime >= s.start_time && currentTime <= s.end_time);

  return (
    <div className="space-y-6">
      {/* Hidden synchronized audio elements */}
      {project.media_type === 'audio' && (
        <audio
          ref={origAudioRef}
          src={`/api/projects/${project.id}/media/original-audio`}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => {
            dubAudioRef.current?.pause();
            setPlaying(false);
          }}
        />
      )}
      {hasTranslatedAudio && (
        <audio
          ref={dubAudioRef}
          src={`/api/projects/${project.id}/media/translated-audio?v=${project.updated_at}`}
        />
      )}

      {/* Preview Monitor & Segment Inspector Split */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-stretch">
        <div className="xl:col-span-2 rounded-2xl overflow-hidden bg-[#0A0C10] border border-slate-200 dark:border-white/[0.08] flex flex-col">
          <div className="relative flex-1 min-h-[260px] flex items-center justify-center bg-[#07090D]">
            {project.media_type === 'video' ? (
              <video
                ref={videoRef}
                src={`/api/projects/${project.id}/media/original`}
                className="w-full max-h-[360px] object-contain"
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onEnded={() => {
                  dubAudioRef.current?.pause();
                  setPlaying(false);
                }}
              />
            ) : (
              <div className="w-full px-8 py-12 flex flex-col items-center justify-center gap-4">
                <div className="w-full h-24">
                  <WaveformCanvas
                    peaks={compareMode === 'original' ? project.waveform_original : project.waveform_translated.length ? project.waveform_translated : project.waveform_original}
                    color={compareMode === 'original' ? '#64748B' : '#6366F1'}
                    height={96}
                  />
                </div>
                <p className="text-xs text-slate-400">Audio Studio Monitor · {project.original_filename}</p>
              </div>
            )}

            {/* Live Subtitle Overlay */}
            {activeCaption && (
              <div className="absolute bottom-4 inset-x-6 text-center pointer-events-none">
                <span className="inline-block px-4 py-1.5 rounded-lg bg-black/75 text-white text-sm font-medium backdrop-blur-sm max-w-xl">
                  {compareMode === 'original' ? activeCaption.original_text : activeCaption.translated_text || activeCaption.original_text}
                </span>
              </div>
            )}
          </div>

          {/* Transport Bar */}
          <div className="px-5 py-3.5 bg-[#0F131B] border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? 'Pause playback' : 'Play playback'}
                className="w-9 h-9 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white flex items-center justify-center transition-colors shrink-0"
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
              </button>
              <span className="font-mono text-xs tabular-nums text-slate-200">
                {formatTimecode(currentTime)} <span className="text-slate-500">/ {formatTimecode(duration)}</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 p-0.5 rounded-md bg-white/[0.06]">
                {([
                  { id: 'original', label: 'Original' },
                  { id: 'translated', label: 'Translated' },
                  { id: 'dual', label: 'Compare Mix' },
                ] as const).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setCompareMode(m.id);
                      if (m.id === 'original') setMuteOriginal(false);
                      if (m.id === 'translated') setMuteOriginal(true);
                    }}
                    className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                      compareMode === m.id ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setMuteOriginal((m) => !m)}
                aria-label={muteOriginal ? 'Unmute original audio' : 'Mute original audio'}
                className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white"
              >
                {muteOriginal ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                <span className="hidden sm:inline">{muteOriginal ? 'Orig Muted' : 'Orig On'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Selected Segment Inspector */}
        <aside className="rounded-2xl p-5 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Segment Inspector
            </h3>
            {selectedSeg ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1 block">
                    <span className="text-slate-500 dark:text-slate-400">Start (s)</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      max={duration}
                      value={selectedSeg.start_time}
                      onChange={(e) => updateSelectedTiming(Number(e.target.value), selectedSeg.end_time)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-slate-500 dark:text-slate-400">End (s)</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      max={duration}
                      value={selectedSeg.end_time}
                      onChange={(e) => updateSelectedTiming(selectedSeg.start_time, Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] font-mono tabular-nums"
                    />
                  </label>
                </div>

                <label className="space-y-1 block">
                  <span className="text-slate-500 dark:text-slate-400">Translated Line</span>
                  <textarea
                    rows={3}
                    value={selectedSeg.translated_text}
                    onChange={(e) => {
                      const val = e.target.value;
                      onTranscriptsChanged(
                        transcripts.map((s) => (s.id === selectedSeg.id ? { ...s, translated_text: val } : s)),
                      );
                    }}
                    onBlur={() =>
                      api.updateSegment(project.id, selectedSeg.id, { translated_text: selectedSeg.translated_text })
                    }
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-slate-500 dark:text-slate-400">Voice</span>
                  <select
                    value={selectedSeg.voice_id || project.default_voice_id}
                    onChange={async (e) => {
                      const voiceId = e.target.value;
                      const updated = await api.updateSegment(project.id, selectedSeg.id, { voice_id: voiceId });
                      onTranscriptsChanged(transcripts.map((s) => (s.id === selectedSeg.id ? updated : s)));
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1]"
                  >
                    {VOICE_LIBRARY.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} — {v.style}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <label className="space-y-1 block">
                    <span className="text-slate-500 dark:text-slate-400">Orig Vol ({Math.round(origVolume * 100)}%)</span>
                    <input type="range" min={0} max={1} step={0.05} value={origVolume} onChange={(e) => setOrigVolume(Number(e.target.value))} className="w-full accent-slate-500" />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-slate-500 dark:text-slate-400">Dub Vol ({Math.round(dubVolume * 100)}%)</span>
                    <input type="range" min={0} max={1} step={0.05} value={dubVolume} onChange={(e) => setDubVolume(Number(e.target.value))} className="w-full accent-indigo-500" />
                  </label>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select any segment block on the timeline below to trim timing, edit text, or regenerate its voice.
              </p>
            )}
          </div>

          <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-white/[0.06]">
            {statusMessage && (
              <p className="text-xs text-indigo-600 dark:text-indigo-300">{statusMessage}</p>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!selectedSeg || regenBusy}
                onClick={handleRegenSelected}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium disabled:opacity-50"
              >
                {regenBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                Regenerate
              </button>
              <button
                type="button"
                disabled={syncing || transcripts.length === 0}
                onClick={handleResync}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-white/[0.12] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.06] disabled:opacity-50"
              >
                {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Sync'}
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* 5-Track Synchronized Timeline */}
      <section className="rounded-2xl bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-white/[0.08] overflow-hidden">
        {/* Timeline Header Controls */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-white/[0.07] flex items-center justify-between gap-4">
          <div className="text-xs font-semibold text-slate-900 dark:text-white">
            Multi-Track Timeline
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Zoom out timeline"
              onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-500"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="font-mono text-xs tabular-nums text-slate-500 w-10 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              aria-label="Zoom in timeline"
              onClick={() => setZoom((z) => Math.min(3.5, Number((z + 0.5).toFixed(1))))}
              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-500"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex overflow-x-auto" ref={trackContainerRef}>
          {/* Sticky Track Labels */}
          <div className="w-36 sm:w-44 shrink-0 border-r border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#0E1118] text-xs font-medium text-slate-600 dark:text-slate-400">
            <div className="h-8 border-b border-slate-200 dark:border-white/[0.06] px-3 flex items-center">
              Timecode
            </div>
            <div className="h-12 border-b border-slate-200 dark:border-white/[0.06] px-3 flex items-center">
              Track 1 · Video
            </div>
            <div className="h-14 border-b border-slate-200 dark:border-white/[0.06] px-3 flex items-center">
              Track 2 · Orig Audio
            </div>
            <div className="h-14 border-b border-slate-200 dark:border-white/[0.06] px-3 flex items-center text-indigo-600 dark:text-indigo-300">
              Track 3 · Dub Audio
            </div>
            <div className="h-12 border-b border-slate-200 dark:border-white/[0.06] px-3 flex items-center">
              Track 4 · Orig Text
            </div>
            <div className="h-12 px-3 flex items-center text-indigo-600 dark:text-indigo-300">
              Track 5 · Dub Text
            </div>
          </div>

          {/* Scrollable Track Lanes */}
          <div className="flex-1 min-w-[640px] relative">
            <div style={{ width: `${timelineWidthPct}%` }} className="relative">
              {/* Playhead Line */}
              <div
                aria-hidden="true"
                className="absolute top-0 bottom-0 w-px bg-rose-500 z-20 pointer-events-none"
                style={{ left: `${playheadPct}%` }}
              >
                <div className="w-2.5 h-2.5 -ml-[4.5px] rounded-b-sm bg-rose-500" />
              </div>

              {/* Time Ruler */}
              <div
                onClick={handleTrackClick}
                className="h-8 border-b border-slate-200 dark:border-white/[0.06] relative cursor-pointer select-none bg-slate-50/50 dark:bg-white/[0.02]"
              >
                {ticks.map((t, i) => (
                  <span
                    key={i}
                    className="absolute top-2 font-mono text-[10px] tabular-nums text-slate-500 -translate-x-1/2"
                    style={{ left: `${Math.min(98, Math.max(2, (t / duration) * 100))}%` }}
                  >
                    {formatTimecode(t, false)}
                  </span>
                ))}
              </div>

              {/* Track 1 — Original Video */}
              <div
                onClick={handleTrackClick}
                className="h-12 border-b border-slate-200 dark:border-white/[0.06] p-1.5 relative cursor-pointer"
              >
                {project.media_type === 'video' ? (
                  <div className="w-full h-full rounded-md bg-slate-800/80 dark:bg-slate-700/40 border border-white/10 px-3 flex items-center text-[11px] font-medium text-slate-200 truncate">
                    {project.original_filename} · {project.media_meta?.width ? `${project.media_meta.width}×${project.media_meta.height}` : 'Video'}
                  </div>
                ) : (
                  <div className="w-full h-full rounded-md border border-dashed border-slate-300 dark:border-white/[0.1] px-3 flex items-center text-[11px] text-slate-400">
                    Audio-only project
                  </div>
                )}
              </div>

              {/* Track 2 — Original Audio Waveform */}
              <div
                onClick={handleTrackClick}
                className="h-14 border-b border-slate-200 dark:border-white/[0.06] p-1.5 relative cursor-pointer"
              >
                <div className="w-full h-full rounded-md bg-slate-100 dark:bg-white/[0.03] px-1 overflow-hidden">
                  <WaveformCanvas peaks={project.waveform_original} color="#64748B" height={44} />
                </div>
              </div>

              {/* Track 3 — Translated Audio Segments */}
              <div
                onClick={handleTrackClick}
                className="h-14 border-b border-slate-200 dark:border-white/[0.06] relative cursor-pointer"
              >
                {transcripts.map((seg) => {
                  const left = (seg.start_time / duration) * 100;
                  const width = Math.max(2, ((seg.end_time - seg.start_time) / duration) * 100);
                  const selected = seg.id === selectedId;
                  return (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedId(seg.id);
                        seekTo(seg.start_time);
                      }}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      className={`absolute top-1.5 bottom-1.5 rounded-md border overflow-hidden text-left transition-colors ${
                        selected
                          ? 'bg-indigo-500/30 border-indigo-400 ring-1 ring-indigo-400 z-10'
                          : seg.audio_status === 'completed'
                            ? 'bg-indigo-500/18 border-indigo-500/40 hover:bg-indigo-500/25'
                            : 'bg-amber-500/15 border-amber-500/40'
                      }`}
                    >
                      <WaveformCanvas
                        peaks={seg.audio_waveform.length ? seg.audio_waveform : [0.2, 0.5, 0.35, 0.7, 0.4, 0.25]}
                        color={selected ? '#A5B4FC' : '#818CF8'}
                        height={44}
                      />
                    </button>
                  );
                })}
              </div>

              {/* Track 4 — Original Transcript */}
              <div className="h-12 border-b border-slate-200 dark:border-white/[0.06] relative">
                {transcripts.map((seg) => {
                  const left = (seg.start_time / duration) * 100;
                  const width = Math.max(2, ((seg.end_time - seg.start_time) / duration) * 100);
                  return (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(seg.id);
                        seekTo(seg.start_time);
                      }}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      className="absolute top-1.5 bottom-1.5 px-2 rounded bg-slate-200/80 dark:bg-white/[0.06] text-[11px] text-slate-700 dark:text-slate-300 truncate text-left hover:bg-slate-300/70 dark:hover:bg-white/[0.1]"
                    >
                      {seg.original_text}
                    </button>
                  );
                })}
              </div>

              {/* Track 5 — Translated Transcript */}
              <div className="h-12 relative">
                {transcripts.map((seg) => {
                  const left = (seg.start_time / duration) * 100;
                  const width = Math.max(2, ((seg.end_time - seg.start_time) / duration) * 100);
                  const selected = seg.id === selectedId;
                  return (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(seg.id);
                        seekTo(seg.start_time);
                      }}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      className={`absolute top-1.5 bottom-1.5 px-2 rounded text-[11px] truncate text-left border transition-colors ${
                        selected
                          ? 'bg-blue-600 text-white border-blue-500'
                          : 'bg-blue-500/15 text-blue-700 dark:text-blue-200 border-blue-500/30 hover:bg-blue-500/25'
                      }`}
                    >
                      {seg.translated_text || seg.original_text}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
