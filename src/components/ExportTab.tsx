import { useState } from 'react';
import { Download, Loader2, RotateCcw } from 'lucide-react';
import { formatBytes } from '../shared/mediaMath';
import type { ExportFormat, ExportRecord, ProjectDetail, QualityPreset, VideoCodec } from '../shared/types';
import { api } from '../lib/api';
import { StatusText } from './StatusText';

export function ExportTab({
  detail,
  h265Available,
  onExportCreated,
}: {
  detail: ProjectDetail;
  h265Available: boolean;
  onExportCreated: (exportsList: ExportRecord[]) => void;
}) {
  const { project, exports } = detail;
  const isVideo = project.media_type === 'video';
  const [format, setFormat] = useState<ExportFormat>(isVideo ? 'mp4' : 'mp3');
  const [codec, setCodec] = useState<VideoCodec>('h264');
  const [quality, setQuality] = useState<QualityPreset>('high');
  const [includeOriginalTrack, setIncludeOriginalTrack] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleExport = async () => {
    setRendering(true);
    setError(null);
    try {
      const created = await api.createExport(project.id, {
        format,
        codec,
        quality,
        includeOriginalTrack: format === 'mp4' && includeOriginalTrack,
      });
      onExportCreated([created, ...exports]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setRendering(false);
    }
  };

  const handleRetry = async (exp: ExportRecord) => {
    setRendering(true);
    setError(null);
    try {
      const retried = await api.retryExport(exp.id);
      onExportCreated([retried, ...exports]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export retry failed.');
    } finally {
      setRendering(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl p-6 bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] space-y-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Export Translated Media
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {isVideo
              ? 'Render final dubbed MP4 preserving original resolution and frame rate, or export audio only.'
              : 'Export your synchronized translated audio track as MP3, WAV, or M4A.'}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Output Format</span>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as ExportFormat)}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm"
            >
              {isVideo && <option value="mp4">MP4 (Video + Dubbed Audio)</option>}
              <option value="mp3">MP3 (Compressed Audio)</option>
              <option value="wav">WAV (Lossless PCM Audio)</option>
              <option value="m4a">M4A (AAC Audio)</option>
            </select>
          </label>

          {format === 'mp4' && (
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Video Codec</span>
              <select
                value={codec}
                onChange={(e) => setCodec(e.target.value as VideoCodec)}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm"
              >
                <option value="h264">H.264 (Maximum Compatibility)</option>
                <option value="h265" disabled={!h265Available}>
                  H.265 / HEVC {h265Available ? '(Smaller Size)' : '(Unavailable on server)'}
                </option>
              </select>
            </label>
          )}

          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Quality Preset</span>
            <select
              value={quality}
              onChange={(e) => setQuality(e.target.value as QualityPreset)}
              className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#12161F] border border-slate-200 dark:border-white/[0.1] text-sm"
            >
              <option value="high">High (Original Quality)</option>
              <option value="balanced">Balanced</option>
              <option value="compact">Compact</option>
            </select>
          </label>
        </div>

        {format === 'mp4' && (
          <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeOriginalTrack}
              onChange={(e) => setIncludeOriginalTrack(e.target.checked)}
              className="accent-indigo-600"
            />
            Retain original audio as a secondary selectable track
          </label>
        )}

        {error && (
          <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-200">
            {error}
          </div>
        )}

        <div>
          <button
            type="button"
            disabled={rendering}
            onClick={handleExport}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-gradient-to-r from-indigo-500 to-blue-600 text-white text-sm font-medium hover:from-indigo-400 hover:to-blue-500 disabled:opacity-60"
          >
            {rendering ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {rendering ? 'Rendering Export...' : `Render & Export ${format.toUpperCase()}`}
          </button>
        </div>
      </section>

      {/* Export History */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
          Export History
        </h3>
        {exports.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.12] p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No exports generated for this project yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-white/[0.03]">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-white/[0.07] text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Filename</th>
                  <th className="py-3 px-4">Format</th>
                  <th className="py-3 px-4">Quality</th>
                  <th className="py-3 px-4">Size</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06] text-sm">
                {exports.map((exp) => (
                  <tr key={exp.id}>
                    <td className="py-3.5 px-5 font-medium text-slate-900 dark:text-white truncate max-w-[260px]">
                      {exp.output_filename}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs uppercase text-slate-500">
                      {exp.output_format} {exp.codec && exp.codec !== exp.output_format ? `· ${exp.codec}` : ''}
                    </td>
                    <td className="py-3.5 px-4 text-xs capitalize text-slate-500">
                      {exp.quality}
                      {exp.include_original_track ? ' · Dual Audio' : ''}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-slate-500">
                      {formatBytes(exp.file_size)}
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <StatusText status={exp.status} />
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      {exp.status === 'completed' ? (
                        <a
                          href={`/api/exports/${exp.id}/download`}
                          download={exp.output_filename}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </a>
                      ) : exp.status === 'failed' ? (
                        <button
                          type="button"
                          onClick={() => handleRetry(exp)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-white/[0.12] text-xs font-medium"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Retry
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">{exp.progress}%</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
