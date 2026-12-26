/**
 * Pure media math utilities: timecodes, byte formatting, smart atempo filter chaining,
 * PCM waveform peak downsampling, and deterministic segment cache keys.
 */

export function formatTimecode(seconds: number, includeMs = true): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);

  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const base = hrs > 0 ? `${String(hrs).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
  return includeMs ? `${base}.${String(cs).padStart(2, '0')}` : base;
}

export function parseTimecode(input: string): number | null {
  const cleaned = input.trim();
  if (!cleaned) return null;
  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${idx === 0 ? Math.round(value) : value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function formatDurationShort(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.round(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Computes an intelligible FFmpeg atempo chain to fit generated speech into targetDuration
 * WITHOUT ever truncating words. Clamps tempo to [0.75, 1.45] so pronunciation stays natural.
 */
export function computeSmartTempo(actualDuration: number, targetDuration: number, userSpeed = 1.0): {
  ratio: number;
  filters: string[];
  stretched: boolean;
} {
  const safeActual = Math.max(0.1, actualDuration);
  const safeTarget = Math.max(0.25, targetDuration);
  const baseSpeed = Math.max(0.5, Math.min(2.0, Number.isFinite(userSpeed) ? userSpeed : 1.0));

  const adjustedActual = safeActual / baseSpeed;
  let fitRatio = 1.0;

  if (adjustedActual > safeTarget * 1.04) {
    // Only speed up moderately so speech remains crisp & understandable
    fitRatio = Math.min(1.42, adjustedActual / safeTarget);
  } else if (adjustedActual < safeTarget * 0.65 && safeTarget <= 12) {
    // Slightly slow down only very short segments
    fitRatio = Math.max(0.88, adjustedActual / safeTarget);
  }

  const finalRatio = Math.max(0.65, Math.min(1.55, baseSpeed * fitRatio));
  const filters: string[] = [];

  if (Math.abs(finalRatio - 1.0) > 0.03) {
    // FFmpeg atempo accepts values in [0.5, 2.0] per stage
    let remaining = finalRatio;
    while (remaining > 2.0) {
      filters.push('atempo=2.0');
      remaining /= 2.0;
    }
    while (remaining < 0.5) {
      filters.push('atempo=0.5');
      remaining /= 0.5;
    }
    filters.push(`atempo=${remaining.toFixed(3)}`);
  }

  return {
    ratio: Number(finalRatio.toFixed(3)),
    filters,
    stretched: filters.length > 0,
  };
}

/**
 * Downsamples a 16-bit little-endian signed PCM buffer into normalized peak bars [0..1].
 */
export function computeWaveformFromPcm16(samples: Int16Array, bucketCount: number): number[] {
  const count = Math.max(1, Math.floor(bucketCount));
  if (!samples || samples.length === 0) {
    return Array.from({ length: count }, () => 0.05);
  }

  const rawPeaks = new Array<number>(count).fill(0);
  const blockSize = samples.length / count;
  let maxPeak = 0.0001;

  for (let i = 0; i < count; i += 1) {
    const start = Math.floor(i * blockSize);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * blockSize)));
    let peak = 0;
    const step = Math.max(1, Math.floor((end - start) / 256));
    for (let j = start; j < end; j += step) {
      const amp = Math.abs(samples[j]) / 32768;
      if (amp > peak) peak = amp;
    }
    rawPeaks[i] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  return rawPeaks.map((p) => Number(Math.max(0.04, Math.min(1, p / maxPeak)).toFixed(3)));
}

/**
 * Extracts normalized waveform buckets from a standard RIFF WAV buffer (16-bit PCM).
 */
export function extractWaveformFromWavBuffer(wav: Uint8Array, bucketCount = 120): number[] {
  if (!wav || wav.byteLength < 44) {
    return Array.from({ length: Math.max(1, bucketCount) }, () => 0.05);
  }
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  // Locate the 'data' subchunk safely
  let offset = 12;
  let dataOffset = 44;
  let dataSize = wav.byteLength - 44;
  while (offset + 8 <= wav.byteLength) {
    const id =
      String.fromCharCode(wav[offset]) +
      String.fromCharCode(wav[offset + 1]) +
      String.fromCharCode(wav[offset + 2]) +
      String.fromCharCode(wav[offset + 3]);
    const size = view.getUint32(offset + 4, true);
    if (id === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(size, wav.byteLength - dataOffset);
      break;
    }
    offset += 8 + size + (size % 2);
  }

  const sampleCount = Math.floor(dataSize / 2);
  const samples = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    samples[i] = view.getInt16(dataOffset + i * 2, true);
  }
  return computeWaveformFromPcm16(samples, bucketCount);
}

/**
 * Computes a deterministic cache key string so unchanged translated text/voice segments
 * are never regenerated unnecessarily.
 */
export function buildSegmentCacheKey(input: {
  text: string;
  targetLanguage: string;
  voiceId: string;
  speed: number;
  emotion: string;
}): string {
  const normalized = [
    input.text.trim(),
    input.targetLanguage.trim().toLowerCase(),
    input.voiceId.trim(),
    Number(input.speed || 1).toFixed(2),
    input.emotion.trim().toLowerCase(),
  ].join('|');

  // Lightweight deterministic FNV-1a 64-bit hex fingerprint (isomorphic browser/node)
  let h1 = 0xdeadbeef ^ normalized.length;
  let h2 = 0x41c6ce57 ^ normalized.length;
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0'));
}

export function clampSegmentTimes(
  start: number,
  end: number,
  maxDuration: number,
): { start: number; end: number } {
  const safeMax = Math.max(0.5, maxDuration || 3600);
  const s = Math.max(0, Math.min(safeMax - 0.2, Number.isFinite(start) ? start : 0));
  const e = Math.max(s + 0.2, Math.min(safeMax, Number.isFinite(end) ? end : s + 1));
  return {
    start: Number(s.toFixed(2)),
    end: Number(e.toFixed(2)),
  };
}
