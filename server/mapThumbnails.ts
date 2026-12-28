import { lstat } from "node:fs/promises";
import path from "node:path";
import type { RequestHandler } from "express";

// This route only reads flat, local map uploads. No remote URLs, arbitrary
// dimensions or files in nested project folders. Nothing is written to disk.
export function mapThumbnails(root: string): RequestHandler {
  const cache = new Map<string, Buffer>();
  const pending = new Map<string, Promise<Buffer>>();
  const workers = [Promise.resolve(), Promise.resolve()];
  let cursor = 0;
  let bytes = 0;

  async function resize(file: string, originalSize: number) {
    const { default: sharp } = await import("sharp");
    const buffer = await sharp(file, { limitInputPixels: 24000000 })
      .rotate().resize(384, 320, { fit: "inside", withoutEnlargement: true }).webp({ quality: 76 }).toBuffer();
    if (buffer.length >= originalSize) throw new Error("Prefer original");
    return buffer;
  }

  return async (req, res) => {
    const name = req.params.file;
    if (!/^[\w-]+\.(jpe?g|png|webp)$/i.test(name)) return res.sendStatus(404);
    const file = path.join(root, name);
    const fallback = () => res.set("Cache-Control", "no-store").redirect(302, "/uploads/" + name);
    try {
      const stat = await lstat(file);
      if (!stat.isFile()) return res.sendStatus(404);
      if (stat.size > 12 * 1024 * 1024) return fallback();
      const key = name + ":" + stat.mtimeMs + ":" + stat.size;
      let image = cache.get(key);
      if (!image) {
        let job = pending.get(key);
        if (!job) {
          if (pending.size >= 24) return fallback();
          const slot = cursor++ % workers.length;
          job = workers[slot].then(() => resize(file, stat.size)).then(buffer => {
            cache.set(key, buffer);
            bytes += buffer.length;
            while (bytes > 12 * 1024 * 1024 || cache.size > 512) {
              const oldest = cache.keys().next().value;
              bytes -= cache.get(oldest)!.length;
              cache.delete(oldest);
            }
            return buffer;
          }).finally(() => pending.delete(key));
          workers[slot] = job.then(() => {}, () => {});
          pending.set(key, job);
        }
        image = await job;
      }
      res.set("Cache-Control", "public, max-age=300, must-revalidate").type("image/webp").send(image);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return res.sendStatus(404);
      return fallback();
    }
  };
}
