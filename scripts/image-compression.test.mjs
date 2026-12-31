import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { compressImageForUpload } from "../src/lib/imageCompression.ts";

// Simulate WebKit falling back to PNG for the WebP probe, then adding
// EXIF to its JPEG output regardless of the original file's metadata.
test("WebKit canvas uploads strip APP1 without altering pixels or the colour profile", async (t) => {
  const png = await sharp({
    create: { width: 40, height: 28, channels: 3, background: "#ef793b" },
  }).png().toBuffer();
  const jpeg = await sharp(png).withMetadata().jpeg().toBuffer();
  assert.ok((await sharp(jpeg).metadata()).exif);
  const file = new File([png], "test.png", { type: "image/png" });
  const canvas = {
    getContext: () => ({ fillRect() {}, drawImage() {} }),
    toBlob(done, type) {
      done(type === "image/jpeg" ? new Blob([jpeg], { type }) : file);
    },
  };
  globalThis.document = { createElement: () => canvas };
  globalThis.createImageBitmap = async () => ({ width: 40, height: 28, close() {} });
  t.after(() => {
    delete globalThis.document;
    delete globalThis.createImageBitmap;
  });

  // Avatar, reply and the smallest-available fallback use the same encoder.
  for (const args of [[60 * 1024, 100 * 1024, 640], [260 * 1024, 300 * 1024, 1600, "jpeg"], [1, 100 * 1024, 640]]) {
    const encoded = await compressImageForUpload(file, ...args);
    assert.equal(encoded.type, "image/jpeg");
    assert.equal(encoded.name, "test.jpg");
    const result = sharp(Buffer.from(await encoded.arrayBuffer()));
    const meta = await result.metadata();
    assert.equal(meta.exif, undefined);
    assert.deepEqual(meta.icc, (await sharp(jpeg).metadata()).icc);
    assert.deepEqual(await result.raw().toBuffer(), await sharp(jpeg).raw().toBuffer());
  }
});
