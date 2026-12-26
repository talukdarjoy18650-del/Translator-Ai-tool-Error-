import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileAudio,
  FileVideo,
  Loader2,
  RotateCcw,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  EMOTION_PRESETS,
  MAX_UPLOAD_BYTES,
  SUPPORTED_AUDIO_EXTENSIONS,
  SUPPORTED_LANGUAGES,
  SUPPORTED_VIDEO_EXTENSIONS,
  TARGET_LANGUAGES,
  VOICE_LIBRARY,
} from '../shared/config';
import { detectMediaTypeFromFilename, getFileExtension } from '../shared/pipeline';
import { formatBytes, formatDurationShort } from '../shared/mediaMath';
import type { MediaType, ProjectDetail, UserSettings } from '../shared/types';
import { api } from '../lib/api';

interface QueuedFile {
  id: string;
  file: File;
  projectName: string;
  mediaType: MediaType | null;
  format: string;
  duration: number | null;
  status: 'ready' | 'invalid' | 'uploading' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  uploadedBytes: number;
  error: string | null;
  projectId?: string;
  abort?: () => void;
}

function readClientDuration(file: File, mediaType: MediaType): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement(mediaType === 'video' ? 'video' : 'audio');
    el.preload = 'metadata';
    const timer = window.setTimeout(() => {
      URL.revokeObjectURL(url);
      resolve(null);
    }, 3500);
    el.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null;
      URL.revokeObjectURL(url);
      resolve(dur);
    };
    el.onerror = () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(null);
    };
    el.src = url;
  });
}

export function NewProjectView({
  settings,
  initialTargetLang,
  onProjectCreated,
}: {
  settings: UserSettings | null;
  initialTargetLang?: string;
  onProjectCreated: (detail: ProjectDetail) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [sourceLanguage, setSourceLanguage] = useState(settings?.default_source_language || 'auto');
  const [targetLanguage, setTargetLanguage] = useState(initialTargetLang || settings?.default_target_language || 'hi');
  const [voiceId, setVoiceId] = useState(settings?.default_voice_id || 'Kore');
  const [voiceSpeed, setVoiceSpeed] = useState(settings?.default_voice_speed || 1.0);
  const [voiceEmotion, setVoiceEmotion] = useState(settings?.default_voice_emotion || EMOTION_PRESETS[0]);
  const [autoStart, setAutoStart] = useState(true);
  const [creatingSample, setCreatingSample] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const enqueueFiles = async (files: FileList | File[]) => {
    setGlobalError(null);
    const list = Array.from(files);
    if (list.length === 0) return;

    const entries: QueuedFile[] = list.map((file) => {
      const mediaType = detectMediaTypeFromFilename(file.name);
      const ext = getFileExtension(file.name).toUpperCase();
      let status: QueuedFile['status'] = 'ready';
      let error: string | null = null;

      if (!mediaType) {
        status = 'invalid';
        error = `Unsupported format (.${ext || 'unknown'}). Use MP4, MKV, MOV, WEBM, AVI, MP3, WAV, M4A, AAC, FLAC, or OGG.`;
      } else if (file.size === 0) {
        status = 'invalid';
        error = 'File is empty (0 bytes).';
      } else if (file.size > MAX_UPLOAD_BYTES) {
        status = 'invalid';
        error = `File exceeds maximum size of ${formatBytes(MAX_UPLOAD_BYTES)}.`;
      }

      return {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        projectName: file.name.replace(/\.[^.]+$/, '').slice(0, 80),
        mediaType,
        format: ext || 'FILE',
        duration: null,
        status,
        progress: 0,
        uploadedBytes: 0,
        error,
      };
    });

    setQueue((prev) => [...prev, ...entries]);

    // Inspect duration asynchronously without blocking UI
    for (const entry of entries) {
      if (entry.mediaType && entry.status === 'ready') {
        const dur = await readClientDuration(entry.file, entry.mediaType);
        if (dur !== null) {
          setQueue((prev) =>
            prev.map((q) => (q.id === entry.id ? { ...q, duration: dur } : q)),
          );
        }
      }
    }
  };

  const uploadItem = async (itemId: string) => {
    const target = queue.find((q) => q.id === itemId);
    if (!target || target.status === 'invalid') return;

    const { promise, abort } = api.uploadProject(
      {
        file: target.file,
        projectName: target.projectName,
        sourceLanguage,
        targetLanguage,
        voiceId,
        voiceSpeed,
        voiceEmotion,
        autoStart,
      },
      (loaded, _total, pct) => {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === itemId ? { ...q, uploadedBytes: loaded, progress: pct } : q,
          ),
        );
      },
    );

    setQueue((prev) =>
      prev.map((q) =>
        q.id === itemId ? { ...q, status: 'uploading', progress: 0, error: null, abort } : q,
      ),
    );

    try {
      const detail = await promise;
      setQueue((prev) =>
        prev.map((q) =>
          q.id === itemId
            ? { ...q, status: 'completed', progress: 100, projectId: detail.project.id, abort: undefined }
            : q,
        ),
      );
      if (queue.filter((q) => q.status === 'ready' || q.status === 'uploading').length <= 1) {
        onProjectCreated(detail);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setQueue((prev) =>
        prev.map((q) =>
          q.id === itemId
            ? {
                ...q,
                status: msg === 'Upload cancelled' ? 'cancelled' : 'failed',
                error: msg === 'Upload cancelled' ? null : msg,
                abort: undefined,
              }
            : q,
        ),
      );
    }
  };

  const handleUploadAll = async () => {
    const readyItems = queue.filter((q) => q.status === 'ready' || q.status === 'failed' || q.status === 'cancelled');
    if (readyItems.length === 0) return;
    for (const item of readyItems) {
      await uploadItem(item.id);
    }
  };

  const handleSampleDemo = async () => {
    setCreatingSample(true);
    setGlobalError(null);
    try {
      const detail = await api.createSampleProject(targetLanguage, voiceId);
      onProjectCreated(detail);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Could not create sample video.');
    } finally {
      setCreatingSample(false);
    }
  };

  const readyCount = queue.filter((q) => q.status === 'ready' || q.status === 'failed' || q.status === 'cancelled').length;

  return (
    <div className="space-y-8 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            New Translation Project
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Upload video or audio files to start speech recognition, translation, voice synthesis, and timeline sync.
          </p>
        </div>
        <button
          type="button"
          disabled={creatingSample}
          onClick={handleSampleDemo}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-white/[0.12] bg-white dark:bg-white/[0.04] text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          {creatingSample ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileVideo className="w-4 h-4" />}
          {creatingSample ? 'Generating Sample...' : 'Create Demo Video'}
        </button>
      </div>

      {globalError && (
        <div className="flex items-start gap-3 p-4 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-200">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{globalError}</span>
        </div>
      )}

      {/* Drag & Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files) void enqueueFiles(e.dataTransfer.files);
        }}
        className={`rounded-2xl border-2 border-dashed p-10 text-center transition-colors ${
          dragActive
            ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/10'
            : 'border-slate-300 dark:border-white/[0.14] bg-white dark:bg-white/[0.02]'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          aria-label="Upload video or audio files"
          accept={[...SUPPORTED_VIDEO_EXTENSIONS, ...SUPPORTED_AUDIO_EXTENSIONS].join(',')}
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void enqueueFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 flex items-center justify-center">
          <UploadCloud className="w-7 h-7" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-slate-900 dark:text-white">
          Drag and drop media files here
        </h2>
        <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
          Video: MP4, MKV, MOV, WEBM, AVI · Audio: MP3, WAV, M4A, AAC, FLAC, OGG · Up to {formatBytes(MAX_UPLOAD_BYTES)}
        </p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-medium hover:opacity-90 transition-opacity"
        >
          Browse Files
        </button>
      </div>

      {/* Translation & Voice Settings */}
      <section className="rounded-2xl p-6 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] space-y-5">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          Translation &amp; Voice Configuration
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Source Language</span>
            <select
              value={sourceLanguage}
              onChange={(e) => setSourceLanguage(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Target Language</span>
            <select
              value={targetLanguage}
              onChange={(e) => setTargetLanguage(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {TARGET_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">AI Voice</span>
            <select
              value={voiceId}
              onChange={(e) => setVoiceId(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {VOICE_LIBRARY.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} · {v.style}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Voice Delivery</span>
            <select
              value={voiceEmotion}
              onChange={(e) => setVoiceEmotion(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {EMOTION_PRESETS.map((preset) => (
                <option key={preset} value={preset}>
                  {preset}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-200 dark:border-white/[0.06]">
          <label className="flex items-center gap-3 text-sm text-slate-700 dark:text-slate-300">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
              Speaking Speed
            </span>
            <input
              type="range"
              min={0.75}
              max={1.4}
              step={0.05}
              value={voiceSpeed}
              onChange={(e) => setVoiceSpeed(Number(e.target.value))}
              className="w-36 accent-indigo-500"
            />
            <span className="font-mono text-xs tabular-nums w-10">{voiceSpeed.toFixed(2)}x</span>
          </label>

          <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoStart}
              onChange={(e) => setAutoStart(e.target.checked)}
              className="rounded border-slate-300 accent-indigo-600"
            />
            Start AI processing automatically after upload
          </label>
        </div>
      </section>

      {/* Queued Files */}
      {queue.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Upload Queue ({queue.length})
            </h2>
            <button
              type="button"
              disabled={readyCount === 0}
              onClick={handleUploadAll}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-gradient-to-r from-indigo-500 to-blue-600 text-white text-sm font-medium hover:from-indigo-400 hover:to-blue-500 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              Upload &amp; Process ({readyCount})
            </button>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-white/[0.06] rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-white/[0.03] overflow-hidden">
            {queue.map((item) => (
              <div key={item.id} className="p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-white/[0.06] flex items-center justify-center text-slate-500 dark:text-slate-400 shrink-0">
                      {item.mediaType === 'video' ? <FileVideo className="w-5 h-5" /> : <FileAudio className="w-5 h-5" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <input
                        type="text"
                        aria-label={`Project name for ${item.file.name}`}
                        value={item.projectName}
                        disabled={item.status === 'uploading' || item.status === 'completed'}
                        onChange={(e) =>
                          setQueue((prev) =>
                            prev.map((q) => (q.id === item.id ? { ...q, projectName: e.target.value } : q)),
                          )
                        }
                        className="w-full max-w-sm bg-transparent text-sm font-medium text-slate-900 dark:text-white border-b border-transparent focus:border-indigo-500 focus:outline-none truncate"
                      />
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-2 font-mono tabular-nums">
                        <span>{item.mediaType ? item.mediaType.toUpperCase() : 'UNSUPPORTED'}</span>
                        <span>·</span>
                        <span>{item.format}</span>
                        <span>·</span>
                        <span>{formatBytes(item.file.size)}</span>
                        {item.duration !== null && (
                          <>
                            <span>·</span>
                            <span>{formatDurationShort(item.duration)}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.status === 'uploading' && (
                      <button
                        type="button"
                        onClick={() => item.abort?.()}
                        aria-label={`Cancel upload for ${item.projectName}`}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                      >
                        <X className="w-3.5 h-3.5" />
                        Cancel
                      </button>
                    )}
                    {(item.status === 'failed' || item.status === 'cancelled') && (
                      <button
                        type="button"
                        onClick={() => uploadItem(item.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/10"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Retry
                      </button>
                    )}
                    {item.status === 'completed' && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                        Uploaded
                      </span>
                    )}
                    {item.status !== 'uploading' && (
                      <button
                        type="button"
                        aria-label={`Remove ${item.projectName}`}
                        onClick={() => setQueue((prev) => prev.filter((q) => q.id !== item.id))}
                        className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {item.status === 'uploading' && (
                  <div className="space-y-1">
                    <div className="h-1.5 rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-indigo-500 to-blue-500 transition-[width] duration-150"
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>Uploading {formatBytes(item.uploadedBytes)} / {formatBytes(item.file.size)}</span>
                      <span>{item.progress}%</span>
                    </div>
                  </div>
                )}

                {item.error && (
                  <div className="flex items-start gap-2 text-xs text-rose-600 dark:text-rose-400">
                    <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    <span>{item.error}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
