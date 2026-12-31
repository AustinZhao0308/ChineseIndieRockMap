export const uploadLimitBytes = 300 * 1024;
const sourceLimitBytes = 12 * 1024 * 1024;
const maxDimension = 1800;

const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality));

const outputName = (name: string, mime: string) => `${name.replace(/\.[^.]+$/, "") || "image"}.${mime === "image/jpeg" ? "jpg" : "webp"}`;

export const compressImageForUpload = async (file: File, targetBytes = 260 * 1024, limit = uploadLimitBytes, edge = maxDimension, forceEncode: boolean | "jpeg" = false) => {
  if (!file.type.startsWith("image/")) throw new Error("请选择图片文件。");
  if (["image/gif", "image/svg+xml"].includes(file.type)) throw new Error("请上传 JPG、PNG、WebP 或 HEIC 图片。");
  if (file.size > sourceLimitBytes) throw new Error("图片原文件不能超过 12MB。");
  if (!forceEncode && file.size <= limit && edge === maxDimension) return file;

  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("无法读取这张图片，请换一张 JPG、PNG 或 WebP 图片。");

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("当前浏览器不支持图片压缩。");
  }

  try {
    // WebKit may silently encode PNG when asked for WebP.
    const mime = forceEncode !== "jpeg" && (await canvasBlob(canvas, "image/webp", 0.8))?.type === "image/webp" ? "image/webp" : "image/jpeg";
    const initialScale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    let width = Math.max(1, Math.round(bitmap.width * initialScale));
    let height = Math.max(1, Math.round(bitmap.height * initialScale));
    let smallest: Blob | null = null;

    for (let resizeAttempt = 0; resizeAttempt < 4; resizeAttempt += 1) {
      canvas.width = width;
      canvas.height = height;
      if (mime === "image/jpeg") {
        context.fillStyle = "#fff";
        context.fillRect(0, 0, width, height);
      }
      context.drawImage(bitmap, 0, 0, width, height);

      for (const quality of [0.86, 0.78, 0.7, 0.62, 0.54, 0.46]) {
        const blob = await canvasBlob(canvas, mime, quality);
        if (!blob || blob.type !== mime) continue;
        if (!smallest || blob.size < smallest.size) smallest = blob;
        if (blob.size <= targetBytes) {
          return new File([blob], outputName(file.name, mime), { type: mime, lastModified: Date.now() });
        }
      }

      const ratio = smallest?.size ? Math.sqrt(targetBytes / smallest.size) : 0.82;
      const nextScale = Math.max(0.7, Math.min(0.86, ratio * 0.96));
      width = Math.max(1, Math.round(width * nextScale));
      height = Math.max(1, Math.round(height * nextScale));
    }

    if (!smallest || smallest.size > limit) throw new Error(`图片压缩后仍超过 ${limit/1024}KB，请换一张更简单或更小的图片。`);
    return new File([smallest], outputName(file.name, mime), { type: mime, lastModified: Date.now() });
  } finally {
    bitmap.close();
    canvas.width = 0;
  }
};

export const formatBytes = (bytes: number) => {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
};
