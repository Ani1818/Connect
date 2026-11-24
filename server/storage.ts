import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { promisify } from 'util';
import {
  BACKUPS_ROOT,
  DATABASE_ROOT,
  STORAGE_CATEGORIES,
  STORAGE_ROOT,
  StorageCategory,
} from './security.js';

const execFileAsync = promisify(execFile);

export function ensureLocalDirectories(): void {
  fs.mkdirSync(DATABASE_ROOT, { recursive: true });
  fs.mkdirSync(BACKUPS_ROOT, { recursive: true });
  fs.mkdirSync(STORAGE_ROOT, { recursive: true });
  for (const category of STORAGE_CATEGORIES) {
    fs.mkdirSync(path.join(STORAGE_ROOT, category), { recursive: true });
  }
}

const ALLOWED_MIME_TYPES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'application/zip': '.zip',
};

export function createCategoryUploader(category: StorageCategory, maxSizeMb = 30) {
  ensureLocalDirectories();
  const targetDir = path.join(STORAGE_ROOT, category);

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, targetDir);
    },
    filename: (_req, file, cb) => {
      const ext = ALLOWED_MIME_TYPES[file.mimetype] || path.extname(file.originalname).toLowerCase().slice(0, 8) || '.bin';
      const uniqueName = `${crypto.randomUUID()}${ext}`;
      cb(null, uniqueName);
    },
  });

  return multer({
    storage,
    limits: { fileSize: maxSizeMb * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (ALLOWED_MIME_TYPES[file.mimetype]) {
        cb(null, true);
      } else {
        const err = new Error(`Unsupported file type: ${file.mimetype}`) as Error & { statusCode?: number };
        err.statusCode = 400;
        cb(err);
      }
    },
  });
}

export async function generateVideoThumbnail(videoPath: string, outputThumbPath: string): Promise<boolean> {
  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      videoPath,
      '-ss',
      '00:00:00.500',
      '-vframes',
      '1',
      '-vf',
      'scale=540:-1',
      outputThumbPath,
    ]);
    return fs.existsSync(outputThumbPath);
  } catch {
    return false;
  }
}

export async function trimVideoFile(
  inputPath: string,
  outputPath: string,
  startSec: number,
  durationSec: number
): Promise<boolean> {
  try {
    const safeStart = Math.max(0, Number(startSec) || 0);
    const safeDur = Math.min(90, Math.max(2, Number(durationSec) || 15));
    await execFileAsync('ffmpeg', [
      '-y',
      '-ss',
      String(safeStart),
      '-i',
      inputPath,
      '-t',
      String(safeDur),
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      outputPath,
    ]);
    return fs.existsSync(outputPath);
  } catch {
    return false;
  }
}

export function getDirectorySizeBytes(dirPath: string): { totalBytes: number; fileCount: number } {
  if (!fs.existsSync(dirPath)) return { totalBytes: 0, fileCount: 0 };
  let totalBytes = 0;
  let fileCount = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.gitkeep') continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const sub = getDirectorySizeBytes(full);
      totalBytes += sub.totalBytes;
      fileCount += sub.fileCount;
    } else {
      totalBytes += fs.statSync(full).size;
      fileCount += 1;
    }
  }
  return { totalBytes, fileCount };
}

export function getStorageStats() {
  ensureLocalDirectories();
  const breakdown: Record<string, { bytes: number; files: number }> = {};
  let totalBytes = 0;
  let totalFiles = 0;
  for (const category of STORAGE_CATEGORIES) {
    const info = getDirectorySizeBytes(path.join(STORAGE_ROOT, category));
    breakdown[category] = { bytes: info.totalBytes, files: info.fileCount };
    totalBytes += info.totalBytes;
    totalFiles += info.fileCount;
  }
  const dbPath = path.join(DATABASE_ROOT, 'connect.db');
  const dbBytes = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  return { totalBytes, totalFiles, dbBytes, breakdown };
}
