import fs from 'fs';
import { EventEmitter } from 'events';
import type { ExportFormat, PipelineEvent, QualityPreset, TaskType, VideoCodec } from '../src/shared/types.ts';
import { calculatePipelineProgress } from '../src/shared/pipeline.ts';
import { buildSegmentCacheKey } from '../src/shared/mediaMath.ts';
import {
  getExportById,
  getProjectById,
  getTaskByType,
  getTasksForProject,
  getTranscriptById,
  getTranscriptsForProject,
  nowIso,
  recordAudioSegment,
  replaceTranscripts,
  updateExportRecord,
  updateProject,
  updateTask,
  updateTranscriptSegment,
} from './db.ts';
import {
  buildSynchronizedAudioTrack,
  exportTranslatedAudio,
  extractAudioTracks,
  extractWavDuration,
  extractWaveformFromAudioFile,
  renderTranslatedVideo,
} from './media.ts';
import {
  detectLanguageAndSegmentTranscript,
  generateSpeechWav,
  recognizeSpeechFromAudio,
  translateTranscriptSegments,
} from './ai.ts';
import { ensureProjectDirs, removeFileSafe, resolveSafePath } from './storage.ts';

export const pipelineEvents = new EventEmitter();
pipelineEvents.setMaxListeners(100);

const activeProjects = new Set<string>();
const cancelledProjects = new Set<string>();

function emitEvent(type: PipelineEvent['type'], projectId: string, payload: unknown): void {
  const evt: PipelineEvent = {
    type,
    projectId,
    payload,
    timestamp: nowIso(),
  };
  pipelineEvents.emit(`project:${projectId}`, evt);
  pipelineEvents.emit('all', evt);
}

function syncProjectProgress(projectId: string): number {
  const tasks = getTasksForProject(projectId);
  const progress = calculatePipelineProgress(tasks);
  updateProject(projectId, { progress });
  emitEvent('project_updated', projectId, { progress });
  return progress;
}

function isCancelled(projectId: string): boolean {
  return cancelledProjects.has(projectId);
}

export function isProjectActive(projectId: string): boolean {
  return activeProjects.has(projectId);
}

export function requestCancelProject(projectId: string): void {
  cancelledProjects.add(projectId);
  if (!activeProjects.has(projectId)) {
    const tasks = getTasksForProject(projectId);
    for (const t of tasks) {
      if (t.status === 'processing' || t.status === 'waiting' || t.status === 'pending') {
        if (t.status === 'processing') {
          updateTask(t.id, { status: 'cancelled', message: 'Cancelled by user' });
        }
      }
    }
    updateProject(projectId, { status: 'cancelled' });
    emitEvent('project_updated', projectId, { status: 'cancelled' });
  }
}

async function runTaskStep(
  projectId: string,
  taskType: TaskType,
  fn: (reportProgress: (pct: number, message?: string) => void) => Promise<string | void>,
): Promise<boolean> {
  if (isCancelled(projectId)) {
    const t = getTaskByType(projectId, taskType);
    if (t && t.status !== 'completed') {
      const updated = updateTask(t.id, { status: 'cancelled', message: 'Cancelled by user' });
      emitEvent('task_updated', projectId, updated);
    }
    return false;
  }

  const task = getTaskByType(projectId, taskType);
  if (!task) return true; // Audio pipeline skips video-only tasks cleanly
  if (task.status === 'completed') return true; // Preserve completed checkpoints!

  const started = updateTask(task.id, {
    status: 'processing',
    progress: Math.max(5, task.progress),
    message: 'Starting task...',
    error_message: null,
    started_at: nowIso(),
    attempts: task.attempts + 1,
  });
  emitEvent('task_updated', projectId, started);
  syncProjectProgress(projectId);

  try {
    const summary = await fn((pct, msg) => {
      const u = updateTask(task.id, {
        progress: pct,
        message: msg !== undefined ? msg : undefined,
      });
      emitEvent('task_updated', projectId, u);
      syncProjectProgress(projectId);
    });

    if (isCancelled(projectId)) {
      const u = updateTask(task.id, { status: 'cancelled', message: 'Cancelled by user' });
      emitEvent('task_updated', projectId, u);
      return false;
    }

    const done = updateTask(task.id, {
      status: 'completed',
      progress: 100,
      message: summary || 'Completed',
      error_message: null,
      completed_at: nowIso(),
    });
    emitEvent('task_updated', projectId, done);
    syncProjectProgress(projectId);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected task error';
    const failed = updateTask(task.id, {
      status: 'failed',
      error_message: msg,
      message: 'Failed — retry available',
    });
    updateProject(projectId, { status: 'failed', error_message: `${task.label}: ${msg}` });
    emitEvent('task_updated', projectId, failed);
    emitEvent('project_updated', projectId, { status: 'failed', error_message: msg });
    return false;
  }
}

export function startProjectPipeline(projectId: string): boolean {
  if (activeProjects.has(projectId)) return false;
  const project = getProjectById(projectId);
  if (!project) return false;

  cancelledProjects.delete(projectId);
  activeProjects.add(projectId);
  updateProject(projectId, { status: 'processing', error_message: null });
  emitEvent('project_updated', projectId, { status: 'processing', error_message: null });

  void executePipelineAsync(projectId).finally(() => {
    activeProjects.delete(projectId);
    cancelledProjects.delete(projectId);
  });
  return true;
}

async function executePipelineAsync(projectId: string): Promise<void> {
  const dirs = ensureProjectDirs(projectId);
  const recognitionMp3Path = resolveSafePath(dirs.root, 'recognition_audio.mp3');
  const syncedWavPath = resolveSafePath(dirs.root, 'translated_synced.wav');
  const rawTranscriptCachePath = resolveSafePath(dirs.root, 'raw_transcript.txt');

  // TASK 02 — Audio Extraction
  const ok2 = await runTaskStep(projectId, 'audio_extraction', async (progress) => {
    const proj = getProjectById(projectId)!;
    progress(20, 'Extracting audio stream with FFmpeg');
    const extracted = await extractAudioTracks(projectId, proj.original_file_path);
    updateProject(projectId, { waveform_original: extracted.waveform });
    emitEvent('project_updated', projectId, { waveform_original: extracted.waveform });
    progress(100, 'Audio extracted and waveform computed');
    return 'Extracted 16kHz audio and waveform';
  });
  if (!ok2) return;

  // TASK 03 — Speech Recognition
  const ok3 = await runTaskStep(projectId, 'speech_recognition', async (progress) => {
    const proj = getProjectById(projectId)!;
    if (!fs.existsSync(recognitionMp3Path)) {
      await extractAudioTracks(projectId, proj.original_file_path);
    }
    progress(25, 'Transcribing speech with Gemini Speech Recognition');
    const text = await recognizeSpeechFromAudio(recognitionMp3Path);
    fs.writeFileSync(rawTranscriptCachePath, text, 'utf8');
    return `Recognized ${text.split(/\s+/).filter(Boolean).length} words`;
  });
  if (!ok3) return;

  // TASK 04 — Language Detection
  let detectedBundle: { detectedLanguage: string; segments: Array<{ start_time: number; end_time: number; speaker_id: string; text: string }> } | null = null;
  const ok4 = await runTaskStep(projectId, 'language_detection', async (progress) => {
    const proj = getProjectById(projectId)!;
    const rawText = fs.existsSync(rawTranscriptCachePath)
      ? fs.readFileSync(rawTranscriptCachePath, 'utf8')
      : await recognizeSpeechFromAudio(recognitionMp3Path);
    progress(35, 'Detecting spoken language and speaker turns');
    detectedBundle = await detectLanguageAndSegmentTranscript({
      audioFilePath: recognitionMp3Path,
      rawTranscript: rawText,
      duration: proj.duration || 10,
      sourceLanguageHint: proj.source_language,
    });
    updateProject(projectId, { detected_language: detectedBundle.detectedLanguage });
    emitEvent('project_updated', projectId, { detected_language: detectedBundle.detectedLanguage });
    return `Detected language: ${detectedBundle.detectedLanguage.toUpperCase()}`;
  });
  if (!ok4) return;

  // TASK 05 — Transcription (Timestamped Segments)
  const ok5 = await runTaskStep(projectId, 'transcription', async (progress) => {
    const existing = getTranscriptsForProject(projectId);
    if (existing.length > 0) {
      return `Preserved ${existing.length} transcript segments`;
    }
    const proj = getProjectById(projectId)!;
    progress(30, 'Saving timestamped transcript segments');
    if (!detectedBundle) {
      const rawText = fs.existsSync(rawTranscriptCachePath)
        ? fs.readFileSync(rawTranscriptCachePath, 'utf8')
        : '';
      detectedBundle = await detectLanguageAndSegmentTranscript({
        audioFilePath: recognitionMp3Path,
        rawTranscript: rawText || 'Speech segment',
        duration: proj.duration || 10,
        sourceLanguageHint: proj.detected_language || proj.source_language,
      });
    }
    const saved = replaceTranscripts(
      projectId,
      detectedBundle.segments.map((s) => ({
        original_text: s.text,
        start_time: s.start_time,
        end_time: s.end_time,
        speaker_id: s.speaker_id,
      })),
    );
    emitEvent('transcript_updated', projectId, saved);
    return `Created ${saved.length} timestamped segments`;
  });
  if (!ok5) return;

  // TASK 06 — Text Translation
  const ok6 = await runTaskStep(projectId, 'text_translation', async (progress) => {
    const proj = getProjectById(projectId)!;
    const segments = getTranscriptsForProject(projectId);
    const pending = segments.filter((s) => !s.translated_text.trim());
    if (pending.length === 0) {
      return `All ${segments.length} segments already translated`;
    }
    progress(20, `Translating ${pending.length} segments to ${proj.target_language.toUpperCase()}`);
    const translatedMap = await translateTranscriptSegments({
      sourceLanguage: proj.detected_language || proj.source_language,
      targetLanguage: proj.target_language,
      segments: pending.map((s) => ({
        id: s.id,
        text: s.original_text,
        duration: Math.max(0.5, s.end_time - s.start_time),
      })),
    });

    for (const seg of pending) {
      const translated = translatedMap[seg.id] || seg.original_text;
      updateTranscriptSegment(seg.id, projectId, {
        translated_text: translated,
        audio_status: 'pending',
      });
    }
    const updated = getTranscriptsForProject(projectId);
    emitEvent('transcript_updated', projectId, updated);
    return `Translated ${pending.length} segments`;
  });
  if (!ok6) return;

  // TASK 07 — AI Voice Generation (controlled parallel concurrency = 2, skips unchanged cache hits!)
  const ok7 = await runTaskStep(projectId, 'voice_generation', async (progress) => {
    const proj = getProjectById(projectId)!;
    const segments = getTranscriptsForProject(projectId);
    let completedCount = 0;

    const concurrency = 2;
    let cursor = 0;
    const errors: string[] = [];

    const worker = async () => {
      while (cursor < segments.length) {
        if (isCancelled(projectId)) return;
        const idx = cursor++;
        const seg = segments[idx];
        const voiceId = seg.voice_id || proj.speaker_voices[seg.speaker_id] || proj.default_voice_id;
        const emotion = seg.emotion || proj.voice_emotion;
        const speed = seg.speed ?? proj.voice_speed;
        const cacheKey = buildSegmentCacheKey({
          text: seg.translated_text,
          targetLanguage: proj.target_language,
          voiceId,
          speed,
          emotion,
        });

        // Cache hit: never regenerate unchanged audio!
        if (
          seg.audio_status === 'completed' &&
          seg.content_hash === cacheKey &&
          seg.audio_file_path &&
          fs.existsSync(seg.audio_file_path)
        ) {
          completedCount += 1;
          progress(
            Math.round((completedCount / segments.length) * 100),
            `Reused cached voice segment ${completedCount}/${segments.length}`,
          );
          continue;
        }

        try {
          await synthesizeSingleSegment(projectId, seg.id, { voiceId, emotion, speed });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'TTS failure';
          errors.push(`Segment ${idx + 1}: ${msg}`);
        }
        completedCount += 1;
        progress(
          Math.round((completedCount / segments.length) * 100),
          `Synthesized ${completedCount}/${segments.length} voice segments`,
        );
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, segments.length)) }, worker));
    if (errors.length > 0) {
      throw new Error(errors[0]);
    }
    return `Generated ${segments.length} AI voice segments`;
  });
  if (!ok7) return;

  // TASK 08 — Audio Synchronization
  const ok8 = await runTaskStep(projectId, 'audio_synchronization', async (progress) => {
    const proj = getProjectById(projectId)!;
    const segments = getTranscriptsForProject(projectId);
    const synced = await buildSynchronizedAudioTrack({
      projectId,
      targetDuration: proj.duration,
      segments,
      userSpeed: proj.voice_speed,
      onProgress: (pct, msg) => progress(pct, msg),
    });
    updateProject(projectId, { waveform_translated: synced.waveform });
    emitEvent('project_updated', projectId, { waveform_translated: synced.waveform });
    return 'Synchronized translated segments to original timeline';
  });
  if (!ok8) return;

  const currentProj = getProjectById(projectId)!;

  // TASK 09 & 10 — Video-only replacement & rendering
  if (currentProj.media_type === 'video') {
    const previewOutput = resolveSafePath(dirs.exports, `${projectId}_dubbed_preview.mp4`);

    const ok9 = await runTaskStep(projectId, 'audio_replacement', async (progress) => {
      progress(40, 'Preparing translated audio track replacement');
      if (!fs.existsSync(syncedWavPath)) {
        throw new Error('Synchronized audio track is missing.');
      }
      return 'Audio replacement stream mapped';
    });
    if (!ok9) return;

    const ok10 = await runTaskStep(projectId, 'video_rendering', async (progress) => {
      progress(25, 'Rendering dubbed MP4 with FFmpeg');
      await renderTranslatedVideo({
        originalVideoPath: currentProj.original_file_path,
        translatedAudioPath: syncedWavPath,
        outputPath: previewOutput,
        codec: 'h264',
        quality: 'high',
        includeOriginalTrack: false,
      });
      return 'Rendered final dubbed video preserving resolution';
    });
    if (!ok10) return;
  }

  // TASK 11 — Export ready
  const ok11 = await runTaskStep(projectId, 'export', async (progress) => {
    progress(60, 'Finalizing downloadable dubbed media');
    return currentProj.media_type === 'video' ? 'Dubbed video ready for export' : 'Dubbed audio ready for export';
  });
  if (!ok11) return;

  updateProject(projectId, { status: 'completed', progress: 100, error_message: null });
  emitEvent('project_updated', projectId, { status: 'completed', progress: 100 });
}

/**
 * Regenerates ONLY a single transcript segment's AI voice (respects caching unless forced).
 */
export async function synthesizeSingleSegment(
  projectId: string,
  segmentId: string,
  overrides?: { voiceId?: string; emotion?: string; speed?: number },
) {
  const proj = getProjectById(projectId);
  const seg = getTranscriptById(segmentId, projectId);
  if (!proj || !seg) throw new Error('Project or transcript segment not found.');

  const voiceId = overrides?.voiceId || seg.voice_id || proj.speaker_voices[seg.speaker_id] || proj.default_voice_id;
  const emotion = overrides?.emotion || seg.emotion || proj.voice_emotion;
  const speed = overrides?.speed ?? seg.speed ?? proj.voice_speed;
  const text = (seg.translated_text || seg.original_text).trim();
  const cacheKey = buildSegmentCacheKey({
    text,
    targetLanguage: proj.target_language,
    voiceId,
    speed,
    emotion,
  });

  updateTranscriptSegment(segmentId, projectId, {
    audio_status: 'processing',
    error_message: null,
  });
  emitEvent('transcript_updated', projectId, getTranscriptsForProject(projectId));

  try {
    const dirs = ensureProjectDirs(projectId);
    const wavPath = resolveSafePath(dirs.segments, `${segmentId}_${cacheKey}.wav`);
    const wavBuffer = await generateSpeechWav({
      text,
      languageCode: proj.target_language,
      voiceId,
      emotion,
    });
    fs.writeFileSync(wavPath, wavBuffer);

    const dur = await extractWavDuration(wavPath);
    const waveform = await extractWaveformFromAudioFile(wavPath, 48);

    // Clean up older version of this segment if filename changed
    if (seg.audio_file_path && seg.audio_file_path !== wavPath) {
      removeFileSafe(seg.audio_file_path);
    }

    const updated = updateTranscriptSegment(segmentId, projectId, {
      voice_id: overrides?.voiceId !== undefined ? overrides.voiceId : seg.voice_id,
      emotion: overrides?.emotion !== undefined ? overrides.emotion : seg.emotion,
      speed: overrides?.speed !== undefined ? overrides.speed : seg.speed,
      audio_status: 'completed',
      audio_file_path: wavPath,
      audio_duration: dur || Math.max(0.5, seg.end_time - seg.start_time),
      audio_waveform: waveform,
      content_hash: cacheKey,
      error_message: null,
    });

    recordAudioSegment({
      projectId,
      transcriptId: segmentId,
      audioFile: wavPath,
      voiceId,
      contentHash: cacheKey,
      duration: dur,
      status: 'completed',
    });

    emitEvent('transcript_updated', projectId, getTranscriptsForProject(projectId));
    return updated;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Voice generation failed';
    updateTranscriptSegment(segmentId, projectId, {
      audio_status: 'failed',
      error_message: msg,
    });
    emitEvent('transcript_updated', projectId, getTranscriptsForProject(projectId));
    throw err;
  }
}

export async function resyncProjectAudio(projectId: string) {
  const proj = getProjectById(projectId);
  if (!proj) throw new Error('Project not found.');
  const segments = getTranscriptsForProject(projectId);
  const synced = await buildSynchronizedAudioTrack({
    projectId,
    targetDuration: proj.duration,
    segments,
    userSpeed: proj.voice_speed,
  });
  updateProject(projectId, { waveform_translated: synced.waveform });
  emitEvent('project_updated', projectId, { waveform_translated: synced.waveform });
  return synced;
}

export async function runProjectExport(input: {
  projectId: string;
  format: ExportFormat;
  codec: VideoCodec;
  quality: QualityPreset;
  includeOriginalTrack: boolean;
}): Promise<ReturnType<typeof getExportById>> {
  const proj = getProjectById(input.projectId);
  if (!proj) throw new Error('Project not found.');

  if (input.format === 'mp4' && proj.media_type !== 'video') {
    throw new Error('Video export (MP4) is only available for video projects.');
  }

  const dirs = ensureProjectDirs(proj.id);
  const syncedWavPath = resolveSafePath(dirs.root, 'translated_synced.wav');

  // Re-sync if missing
  if (!fs.existsSync(syncedWavPath)) {
    const segments = getTranscriptsForProject(proj.id);
    if (segments.some((s) => s.audio_file_path && fs.existsSync(s.audio_file_path))) {
      await resyncProjectAudio(proj.id);
    } else {
      throw new Error('Please generate voice segments before exporting.');
    }
  }

  const baseName = proj.project_name.replace(/[^\w\-]+/g, '_').slice(0, 60) || 'vocadub_export';
  const ext = input.format;
  const outputFilename = `${baseName}_${proj.target_language}_${Date.now()}.${ext}`;
  const outputPath = resolveSafePath(dirs.exports, outputFilename);

  const exportRec = updateExportRecord(
    (await import('./db.ts')).createExportRecord({
      projectId: proj.id,
      outputFilePath: outputPath,
      outputFilename,
      outputFormat: input.format,
      codec: input.format === 'mp4' ? input.codec : input.format,
      quality: input.quality,
      includeOriginalTrack: input.includeOriginalTrack,
    }).id,
    { progress: 15 },
  )!;

  emitEvent('export_updated', proj.id, exportRec);

  try {
    let size = 0;
    if (input.format === 'mp4') {
      updateExportRecord(exportRec.id, { progress: 35 });
      size = await renderTranslatedVideo({
        originalVideoPath: proj.original_file_path,
        translatedAudioPath: syncedWavPath,
        outputPath,
        codec: input.codec,
        quality: input.quality,
        includeOriginalTrack: input.includeOriginalTrack,
      });
    } else {
      updateExportRecord(exportRec.id, { progress: 45 });
      size = await exportTranslatedAudio({
        translatedAudioPath: syncedWavPath,
        outputPath,
        format: input.format,
        quality: input.quality,
      });
    }

    const done = updateExportRecord(exportRec.id, {
      status: 'completed',
      progress: 100,
      file_size: size,
      completed_at: nowIso(),
    });
    emitEvent('export_updated', proj.id, done);
    return done;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Export rendering failed';
    const failed = updateExportRecord(exportRec.id, {
      status: 'failed',
      error_message: msg,
    });
    emitEvent('export_updated', proj.id, failed);
    throw err;
  }
}
