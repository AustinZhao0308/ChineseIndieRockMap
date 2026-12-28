import { lstat, readdir } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import path from 'node:path';

// Admin inventories run on the same event loop as public traffic. Bound the
// number of concurrent stats, skip links and tolerate files removed mid-scan.
async function scanFiles(root: string, visit: (name: string, stat: Stats) => void) {
  const directories = [root];
  while (directories.length) {
    const dir = directories.pop()!;
    const entries = await readdir(dir, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!entries) {
      if (dir === root) return false;
      continue;
    }
    for (let index = 0; index < entries.length; index += 16) {
      await Promise.all(entries.slice(index, index + 16).map(async entry => {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) directories.push(file);
        if (!entry.isFile()) return;
        const stat = await lstat(file).catch(error => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (stat?.isFile()) visit(file, stat);
      }));
    }
  }
  return true;
}

export async function collectUploadFiles(root: string) {
  const files: { filename: string; path: string; url: string; size: number; modifiedAt: string }[] = [];
  await scanFiles(root, (file, stat) => {
    const relativePath = path.relative(root, file).split(path.sep).join('/');
    files.push({
      filename: path.basename(file),
      path: relativePath,
      url: `/uploads/${relativePath}`,
      size: stat.size,
      modifiedAt: stat.mtime.toISOString()
    });
  });
  return files;
}

export async function measureProjectStorage(directory: string) {
  let bytes = 0;
  let fileCount = 0;
  const synced = await scanFiles(directory, (_file, stat) => {
    bytes += stat.size;
    fileCount += 1;
  });
  return { bytes, fileCount, synced };
}
