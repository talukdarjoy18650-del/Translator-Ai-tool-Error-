import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePipelineProgress,
  computeTaskStats,
  detectMediaTypeFromFilename,
  getPipelineStepsForMedia,
  nextResumableTask,
} from './pipeline.ts';
import {
  buildSegmentCacheKey,
  clampSegmentTimes,
  computeSmartTempo,
  computeWaveformFromPcm16,
  formatBytes,
  formatTimecode,
  parseTimecode,
} from './mediaMath.ts';
import type { TaskRecord } from './types.ts';

function makeTask(overrides: Partial<TaskRecord> & { task_type: TaskRecord['task_type']; task_order: number }): TaskRecord {
  return {
    id: `t-${overrides.task_order}`,
    project_id: 'p1',
    job_id: 'j1',
    label: overrides.task_type,
    status: 'pending',
    progress: 0,
    message: null,
    error_message: null,
    started_at: null,
    completed_at: null,
    attempts: 0,
    ...overrides,
  };
}

test('detectMediaTypeFromFilename identifies supported video and audio formats', () => {
  assert.equal(detectMediaTypeFromFilename('interview.MP4'), 'video');
  assert.equal(detectMediaTypeFromFilename('clip.mkv'), 'video');
  assert.equal(detectMediaTypeFromFilename('scene.webm'), 'video');
  assert.equal(detectMediaTypeFromFilename('podcast.mp3'), 'audio');
  assert.equal(detectMediaTypeFromFilename('master.flac'), 'audio');
  assert.equal(detectMediaTypeFromFilename('notes.ogg'), 'audio');
  assert.equal(detectMediaTypeFromFilename('document.pdf'), null);
  assert.equal(detectMediaTypeFromFilename('noextension'), null);
});

test('audio pipeline skips video-specific replacement and rendering tasks', () => {
  const videoSteps = getPipelineStepsForMedia('video');
  const audioSteps = getPipelineStepsForMedia('audio');
  assert.equal(videoSteps.length, 11);
  assert.equal(audioSteps.length, 9);
  assert.ok(!audioSteps.some((s) => s.type === 'audio_replacement'));
  assert.ok(!audioSteps.some((s) => s.type === 'video_rendering'));
});

test('calculatePipelineProgress computes weighted completion strictly from task states', () => {
  const tasks = getPipelineStepsForMedia('audio').map((s) =>
    makeTask({
      task_type: s.type,
      task_order: s.order,
      status: s.order <= 4 ? 'completed' : s.order === 5 ? 'processing' : 'waiting',
      progress: s.order <= 4 ? 100 : s.order === 5 ? 50 : 0,
    }),
  );
  const pct = calculatePipelineProgress(tasks);
  assert.ok(pct > 35 && pct < 50, `Expected progress between 35 and 50, got ${pct}`);

  const allDone = tasks.map((t) => ({ ...t, status: 'completed' as const, progress: 100 }));
  assert.equal(calculatePipelineProgress(allDone), 100);

  const empty = calculatePipelineProgress([]);
  assert.equal(empty, 0);
});

test('nextResumableTask preserves completed tasks and resumes at first incomplete task', () => {
  const tasks = [
    makeTask({ task_type: 'file_upload', task_order: 1, status: 'completed', progress: 100 }),
    makeTask({ task_type: 'audio_extraction', task_order: 2, status: 'completed', progress: 100 }),
    makeTask({ task_type: 'speech_recognition', task_order: 3, status: 'failed', progress: 20 }),
    makeTask({ task_type: 'language_detection', task_order: 4, status: 'waiting', progress: 0 }),
  ];
  assert.equal(nextResumableTask(tasks)?.task_type, 'speech_recognition');
  const stats = computeTaskStats(tasks);
  assert.equal(stats.completedTasks, 2);
  assert.equal(stats.failedTasks, 1);
  assert.equal(stats.pendingTasks, 1);
});

test('computeSmartTempo adjusts timing gently without clipping speech', () => {
  const fit = computeSmartTempo(5.0, 4.0, 1.0);
  assert.ok(fit.stretched);
  assert.ok(fit.ratio > 1.1 && fit.ratio <= 1.45);
  assert.equal(fit.filters.length, 1);

  const natural = computeSmartTempo(3.0, 3.0, 1.0);
  assert.equal(natural.stretched, false);
  assert.equal(natural.filters.length, 0);

  const extreme = computeSmartTempo(20.0, 2.0, 1.0);
  assert.ok(extreme.ratio <= 1.55, 'Tempo must stay intelligible and clamped');
});

test('formatTimecode, parseTimecode, formatBytes, and clampSegmentTimes behave accurately', () => {
  assert.equal(formatTimecode(65.42), '01:05.42');
  assert.equal(formatTimecode(3661.0, false), '01:01:01');
  assert.equal(parseTimecode('01:05.42'), 65.42);
  assert.equal(parseTimecode('invalid'), null);
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.deepEqual(clampSegmentTimes(-2, 100, 12.5), { start: 0, end: 12.5 });
});

test('computeWaveformFromPcm16 normalizes amplitudes to [0.04..1]', () => {
  const samples = new Int16Array([0, 1000, -16000, 8000, 0, 4000, -4000, 0]);
  const peaks = computeWaveformFromPcm16(samples, 4);
  assert.equal(peaks.length, 4);
  assert.ok(peaks.every((p) => p >= 0.04 && p <= 1));
  assert.equal(Math.max(...peaks), 1);
});

test('buildSegmentCacheKey is deterministic and detects text/voice/speed edits', () => {
  const base = buildSegmentCacheKey({
    text: 'नमस्ते, आप कैसे हैं?',
    targetLanguage: 'hi',
    voiceId: 'Kore',
    speed: 1.0,
    emotion: 'Clear and natural',
  });
  const same = buildSegmentCacheKey({
    text: '  नमस्ते, आप कैसे हैं? ',
    targetLanguage: 'HI',
    voiceId: 'Kore',
    speed: 1,
    emotion: 'clear and natural',
  });
  const changed = buildSegmentCacheKey({
    text: 'नमस्ते, आप कैसे हैं?',
    targetLanguage: 'hi',
    voiceId: 'Puck',
    speed: 1.0,
    emotion: 'Clear and natural',
  });
  assert.equal(base, same);
  assert.notEqual(base, changed);
});
