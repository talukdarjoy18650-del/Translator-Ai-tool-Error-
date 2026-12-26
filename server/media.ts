import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type { MediaMetadata, QualityPreset, TranscriptSegment, VideoCodec } from '../src/shared/types.ts';
import { computeSmartTempo, extractWaveformFromWavBuffer } from '../src/shared/mediaMath.ts';
import { ensureProjectDirs, getFileSizeSafe, removeFileSafe, resolveSafePath } from './storage.ts';

const execFileAsync = promisify(execFile);

export interface ToolAvailability {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  h265Available: boolean;
}

let cachedAvailability: ToolAvailability | null = null;

export async function checkMediaTools(): Promise<ToolAvailability> {
  if (cachedAvailability) return cachedAvailability;
  let ffmpegAvailable = false;
  let ffprobeAvailable = false;
  let h265Available = false;
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 });
    ffmpegAvailable = true;
    try {
      const { stdout } = await execFileAsync('ffmpeg', ['-encoders'], { timeout: 5000 });
      h265Available = stdout.includes('libx265');
    } catch {
      h265Available = false;
    }
  } catch {
    ffmpegAvailable = false;
  }
  try {
    await execFileAsync('ffprobe', ['-version'], { timeout: 5000 });
    ffprobeAvailable = true;
  } catch {
    ffprobeAvailable = false;
  }
  cachedAvailability = { ffmpegAvailable, ffprobeAvailable, h265Available };
  return cachedAvailability;
}

function parseFrameRate(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const n = Number(parts[0]);
    const d = Number(parts[1]);
    if (d > 0 && Number.isFinite(n / d)) return Number((n / d).toFixed(2));
  }
  const v = Number(raw);
  return Number.isFinite(v) && v > 0 ? Number(v.toFixed(2)) : undefined;
}

export async function probeMediaFile(filePath: string): Promise<MediaMetadata> {
  if (!fs.existsSync(filePath)) {
    throw new Error('Uploaded media file could not be found on disk.');
  }
  const size = getFileSizeSafe(filePath);
  if (size < 64) {
    throw new Error('The uploaded file appears empty or corrupted.');
  }

  let stdout = '';
  try {
    const result = await execFileAsync(
      'ffprobe',
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: 25000, maxBuffer: 8 * 1024 * 1024 },
    );
    stdout = result.stdout;
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unreadable media stream';
    throw new Error(`Invalid or corrupted media file. (${detail.slice(0, 120)})`);
  }

  const parsed = JSON.parse(stdout || '{}') as {
    format?: { duration?: string; format_name?: string; bit_rate?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
      sample_rate?: string;
      channels?: number;
      duration?: string;
    }>;
  };

  const streams = parsed.streams || [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  if (!videoStream && !audioStream) {
    throw new Error('No playable audio or video streams were detected in this file.');
  }

  const duration = Number(
    parsed.format?.duration || videoStream?.duration || audioStream?.duration || 0,
  );
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Could not determine media duration. The file may be corrupted or truncated.');
  }

  return {
    duration: Number(duration.toFixed(3)),
    width: videoStream?.width,
    height: videoStream?.height,
    fps: parseFrameRate(videoStream?.r_frame_rate),
    videoCodec: videoStream?.codec_name,
    audioCodec: audioStream?.codec_name,
    sampleRate: audioStream?.sample_rate ? Number(audioStream.sample_rate) : undefined,
    channels: audioStream?.channels,
    bitrate: parsed.format?.bit_rate ? Number(parsed.format.bit_rate) : undefined,
    hasAudio: Boolean(audioStream),
    hasVideo: Boolean(videoStream),
    formatName: parsed.format?.format_name,
  };
}

export async function extractAudioTracks(projectId: string, sourceFilePath: string): Promise<{
  playbackWavPath: string;
  recognitionMp3Path: string;
  waveform: number[];
}> {
  const dirs = ensureProjectDirs(projectId);
  const playbackWavPath = resolveSafePath(dirs.root, 'original_audio.wav');
  const recognitionMp3Path = resolveSafePath(dirs.root, 'recognition_audio.mp3');

  // 16kHz mono PCM WAV for fast waveform extraction & reliable audio playback
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      sourceFilePath,
      '-vn',
      '-acodec',
      'pcm_s16le',
      '-ar',
      '16000',
      '-ac',
      '1',
      playbackWavPath,
    ],
    { timeout: 120000 },
  );

  // Compact MP3 for fast multimodal AI speech recognition upload
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      playbackWavPath,
      '-acodec',
      'libmp3lame',
      '-ab',
      '48k',
      '-ar',
      '16000',
      '-ac',
      '1',
      recognitionMp3Path,
    ],
    { timeout: 120000 },
  );

  const wavBytes = fs.readFileSync(playbackWavPath);
  const waveform = extractWaveformFromWavBuffer(wavBytes, 240);

  return { playbackWavPath, recognitionMp3Path, waveform };
}

export async function extractWavDuration(filePath: string): Promise<number> {
  try {
    const meta = await probeMediaFile(filePath);
    return meta.duration;
  } catch {
    return 0;
  }
}

export async function extractWaveformFromAudioFile(filePath: string, buckets = 48): Promise<number[]> {
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath);
    return extractWaveformFromWavBuffer(raw, buckets);
  } catch {
    return [];
  }
}

export async function splitAudioIntoChunk(
  inputPath: string,
  outputPath: string,
  startSec: number,
  durationSec: number,
): Promise<void> {
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-ss',
      String(Math.max(0, startSec)),
      '-t',
      String(Math.max(1, durationSec)),
      '-i',
      inputPath,
      '-acodec',
      'libmp3lame',
      '-ab',
      '48k',
      '-ar',
      '16000',
      '-ac',
      '1',
      outputPath,
    ],
    { timeout: 60000 },
  );
}

/**
 * Synchronizes all generated segment WAV files into a single duration-matched translated track
 * using smart FFmpeg atempo scaling (preserving full words, never truncating) + adelay + amix.
 */
export async function buildSynchronizedAudioTrack(input: {
  projectId: string;
  targetDuration: number;
  segments: TranscriptSegment[];
  userSpeed: number;
  onProgress?: (pct: number, message: string) => void;
}): Promise<{ syncedWavPath: string; waveform: number[] }> {
  const dirs = ensureProjectDirs(input.projectId);
  const syncedWavPath = resolveSafePath(dirs.root, 'translated_synced.wav');

  const readySegments = input.segments.filter(
    (s) => s.audio_file_path && fs.existsSync(s.audio_file_path),
  );
  if (readySegments.length === 0) {
    throw new Error('No generated audio segments are available to synchronize.');
  }

  const safeDuration = Math.max(
    input.targetDuration || 1,
    ...readySegments.map((s) => s.end_time + 0.5),
  );

  // First stage: time-fit each segment gently so words are never cut off
  const prepared: Array<{ path: string; startMs: number; tempoRatio: number }> = [];
  for (let i = 0; i < readySegments.length; i += 1) {
    const seg = readySegments[i];
    const srcPath = seg.audio_file_path!;
    const actualDur = seg.audio_duration && seg.audio_duration > 0 ? seg.audio_duration : await extractWavDuration(srcPath);
    const slotDur = Math.max(0.4, seg.end_time - seg.start_time);
    const { filters, ratio } = computeSmartTempo(actualDur, slotDur, seg.speed ?? input.userSpeed);

    const outSegPath = resolveSafePath(dirs.temp, `sync_seg_${i}.wav`);
    const args = ['-y', '-i', srcPath];
    if (filters.length > 0) {
      args.push('-filter:a', filters.join(','));
    }
    args.push('-ar', '24000', '-ac', '1', '-acodec', 'pcm_s16le', outSegPath);
    await execFileAsync('ffmpeg', args, { timeout: 60000 });

    prepared.push({
      path: outSegPath,
      startMs: Math.max(0, Math.round(seg.start_time * 1000)),
      tempoRatio: ratio,
    });

    input.onProgress?.(
      Math.round(((i + 1) / readySegments.length) * 60),
      `Time-aligned segment ${i + 1} of ${readySegments.length} (${ratio}x)`,
    );
  }

  // Second stage: place all segments onto a clean silent timeline canvas using adelay + amix
  const inputs: string[] = ['-y', '-f', 'lavfi', '-t', safeDuration.toFixed(3), '-i', 'anullsrc=r=24000:cl=mono'];
  const filterParts: string[] = [];
  const mixLabels: string[] = ['[0:a]'];

  prepared.forEach((p, idx) => {
    inputs.push('-i', p.path);
    const inputIdx = idx + 1;
    const label = `[s${idx}]`;
    filterParts.push(`[${inputIdx}:a]adelay=${p.startMs}|${p.startMs}${label}`);
    mixLabels.push(label);
  });

  // Use normalize=0 so speech keeps full studio loudness across many segments, then alimiter to avoid clipping
  filterParts.push(
    `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[out]`,
  );

  await execFileAsync(
    'ffmpeg',
    [
      ...inputs,
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[out]',
      '-ar',
      '24000',
      '-ac',
      '1',
      '-acodec',
      'pcm_s16le',
      syncedWavPath,
    ],
    { timeout: 180000 },
  );

  // Clean up temporary aligned segment files
  for (const p of prepared) {
    removeFileSafe(p.path);
  }

  input.onProgress?.(95, 'Computing synchronized waveform preview');
  const wavBytes = fs.readFileSync(syncedWavPath);
  const waveform = extractWaveformFromWavBuffer(wavBytes, 240);

  return { syncedWavPath, waveform };
}

/**
 * Replaces the video's audio track with the synchronized translated audio while preserving
 * visual quality. Optionally retains the original audio as a secondary track.
 */
export async function renderTranslatedVideo(input: {
  originalVideoPath: string;
  translatedAudioPath: string;
  outputPath: string;
  codec: VideoCodec;
  quality: QualityPreset;
  includeOriginalTrack: boolean;
}): Promise<number> {
  const availability = await checkMediaTools();
  const useH265 = input.codec === 'h265' && availability.h265Available;

  const args: string[] = [
    '-y',
    '-i',
    input.originalVideoPath,
    '-i',
    input.translatedAudioPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
  ];

  if (input.includeOriginalTrack) {
    args.push('-map', '0:a:0?');
  }

  // Copy video stream cleanly on 'high' H.264 to preserve 100% original resolution, FPS & quality
  if (input.quality === 'high' && !useH265 && path.extname(input.originalVideoPath).toLowerCase() === '.mp4') {
    args.push('-c:v', 'copy');
  } else {
    const crf = input.quality === 'high' ? '18' : input.quality === 'balanced' ? '23' : '28';
    const preset = input.quality === 'compact' ? 'veryfast' : 'medium';
    args.push('-c:v', useH265 ? 'libx265' : 'libx264', '-crf', crf, '-preset', preset, '-pix_fmt', 'yuv420p');
  }

  const audioBitrate = input.quality === 'high' ? '192k' : input.quality === 'balanced' ? '128k' : '96k';
  args.push(
    '-c:a',
    'aac',
    '-b:a',
    audioBitrate,
    '-metadata:s:a:0',
    'title=Translated Dub',
  );
  if (input.includeOriginalTrack) {
    args.push('-metadata:s:a:1', 'title=Original Audio');
  }

  args.push('-movflags', '+faststart', '-shortest', input.outputPath);

  await execFileAsync('ffmpeg', args, { timeout: 300000 });
  return getFileSizeSafe(input.outputPath);
}

/**
 * Exports synchronized audio track to MP3, WAV, or M4A.
 */
export async function exportTranslatedAudio(input: {
  translatedAudioPath: string;
  outputPath: string;
  format: 'mp3' | 'wav' | 'm4a';
  quality: QualityPreset;
}): Promise<number> {
  const args: string[] = ['-y', '-i', input.translatedAudioPath];
  if (input.format === 'mp3') {
    const bitrate = input.quality === 'high' ? '256k' : input.quality === 'balanced' ? '192k' : '128k';
    args.push('-c:a', 'libmp3lame', '-b:a', bitrate, '-ar', '44100');
  } else if (input.format === 'm4a') {
    const bitrate = input.quality === 'high' ? '192k' : input.quality === 'balanced' ? '128k' : '96k';
    args.push('-c:a', 'aac', '-b:a', bitrate, '-ar', '44100', '-movflags', '+faststart');
  } else {
    args.push('-c:a', 'pcm_s16le', '-ar', input.quality === 'high' ? '44100' : '24000');
  }
  args.push(input.outputPath);
  await execFileAsync('ffmpeg', args, { timeout: 180000 });
  return getFileSizeSafe(input.outputPath);
}

/**
 * Generates a real short sample video (.mp4 with real audio track) using FFmpeg so users
 * can test the platform immediately if they don't have a file handy.
 */
export async function generateSampleMediaVideo(outputPath: string, sampleWavPath: string): Promise<void> {
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=#111827:s=1280x720:r=24',
      '-i',
      sampleWavPath,
      '-vf',
      'drawbox=x=80:y=560:w=1120:h=80:color=black@0.45:t=fill,drawgrid=w=160:h=160:t=1:c=white@0.04',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-shortest',
      '-movflags',
      '+faststart',
      outputPath,
    ],
    { timeout: 60000 },
  );
}
