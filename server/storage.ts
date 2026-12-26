import fs from 'fs';
import path from 'path';

export const DATA_ROOT = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.join(DATA_ROOT, 'uploads');
export const PROJECTS_DIR = path.join(DATA_ROOT, 'projects');
export const EXPORTS_DIR = path.join(DATA_ROOT, 'exports');

export function ensureDataDirs(): void {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  fs.mkdirSync(EXPORTS_DIR, { recursive: true });
}

export function resolveSafePath(baseDir: string, ...segments: string[]): string {
  const baseResolved = path.resolve(baseDir);
  const target = path.resolve(baseResolved, ...segments);
  if (target !== baseResolved && !target.startsWith(baseResolved + path.sep)) {
    throw new Error('Access denied: invalid storage path');
  }
  return target;
}

export function isPathInsideDataRoot(candidatePath: string): boolean {
  const baseResolved = path.resolve(DATA_ROOT);
  const resolved = path.resolve(candidatePath);
  return resolved.startsWith(baseResolved + path.sep);
}

export function ensureProjectDirs(projectId: string): {
  root: string;
  segments: string;
  temp: string;
  exports: string;
} {
  const safeId = sanitizeId(projectId);
  const root = resolveSafePath(PROJECTS_DIR, safeId);
  const segments = resolveSafePath(root, 'segments');
  const temp = resolveSafePath(root, 'temp');
  const exports = resolveSafePath(EXPORTS_DIR, safeId);
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(segments, { recursive: true });
  fs.mkdirSync(temp, { recursive: true });
  fs.mkdirSync(exports, { recursive: true });
  return { root, segments, temp, exports };
}

export function sanitizeId(raw: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned) throw new Error('Invalid identifier');
  return cleaned;
}

export function sanitizeFilename(raw: string): string {
  const base = path.basename(String(raw || 'file')).replace(/[^\w.\-() ]+/g, '_').trim();
  return base.slice(0, 140) || 'media_file';
}

export function removeDirSafe(targetPath: string): void {
  if (!isPathInsideDataRoot(targetPath)) return;
  if (fs.existsSync(targetPath)) {
    fs.rmSync(targetPath, { recursive: true, force: true });
  }
}

export function removeFileSafe(targetPath: string | null | undefined): void {
  if (!targetPath) return;
  if (!isPathInsideDataRoot(targetPath)) return;
  if (fs.existsSync(targetPath)) {
    try {
      fs.unlinkSync(targetPath);
    } catch {
      // Ignore cleanup race errors
    }
  }
}

export function getFileSizeSafe(targetPath: string | null | undefined): number {
  if (!targetPath || !fs.existsSync(targetPath)) return 0;
  try {
    return fs.statSync(targetPath).size;
  } catch {
    return 0;
  }
}
