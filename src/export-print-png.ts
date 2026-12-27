import { pipeline } from "node:stream/promises";
import { crc32, createDeflate } from "node:zlib";
import { PNG } from "pngjs";

function chunk(type: string, bytes: Buffer): Buffer {
  const buffer = Buffer.allocUnsafe(bytes.length + 12);
  buffer.writeUInt32BE(bytes.length);
  buffer.write(type, 4, 4, "ascii");
  bytes.copy(buffer, 8);
  buffer.writeUInt32BE(crc32(buffer.subarray(4, -4)), bytes.length + 8);
  return buffer;
}

// Stream one RGBA strip at a time through the same zlib stream. Concatenating
// independent browser PNG files or IDAT streams would end at the first tile.
export async function stitch(
  capture: (top: number) => Promise<Buffer>, step: number, height: number, scale: number,
): Promise<Buffer> {
  let width = 0, rows = 0;
  async function* strips() {
    for (let y = 0; y < height; y += step) {
      const tile = PNG.sync.read(await capture(y));
      if (y === 0) width = tile.width;
      rows += tile.height;
      if (tile.width !== width || Math.abs(rows - Math.min(height, y + step) * scale) >= 1) {
        throw new Error("Chromium returned an incomplete PNG strip");
      }
      // PNG filter 0 has no dependence on the preceding row or strip.
      const stride = width * 4;
      const raw = Buffer.allocUnsafe((stride + 1) * tile.height);
      for (let r = 0; r < tile.height; r++) {
        const at = r * (stride + 1);
        raw[at] = 0;
        tile.data.copy(raw, at + 1, r * stride, (r + 1) * stride);
      }
      yield raw;
    }
  }
  const data: Buffer[] = [];
  await pipeline(strips(), createDeflate({ level: 5 }), async chunks => {
    for await (const block of chunks) data.push(chunk("IDAT", block));
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(rows, 4);
  header[8] = 8;
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header), ...data, chunk("IEND", Buffer.alloc(0)),
  ]);
}
