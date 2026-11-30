import { inflateSync } from "node:zlib";

/** 每行选一次滤波器。Paeth 距离相等时按左、上、左上顺序取值。 */
const predictors = [
  () => 0,
  (left: number) => left,
  (_left: number, up: number) => up,
  (left: number, up: number) => (left + up) >> 1,
  (left: number, up: number, corner: number) => {
    const estimate = left + up - corner;
    const a = Math.abs(estimate - left);
    const b = Math.abs(estimate - up);
    const c = Math.abs(estimate - corner);
    return a <= b && a <= c ? left : b <= c ? up : corner;
  },
] as const;

/** 最小的 PNG 解码：8 位 RGB / RGBA、不隔行（Chromium 截图就是这种）。 */
export function decodePng(png: Buffer) {
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 4;
  const data: Buffer[] = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    const chunk = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      channels = chunk[9] === 2 ? 3 : 4;
    } else if (type === "IDAT") data.push(chunk);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    const input = y * (stride + 1);
    if (raw[input] === 0) {
      raw.copy(pixels, row, input + 1, input + 1 + stride);
      continue;
    }
    const predict = predictors[raw[input] ?? 0] ?? predictors[0];
    for (let x = 0; x < stride; x++) {
      const i = row + x;
      const left = x >= channels ? (pixels[i - channels] ?? 0) : 0;
      const up = y > 0 ? (pixels[i - stride] ?? 0) : 0;
      const corner = x >= channels && y > 0 ? (pixels[i - stride - channels] ?? 0) : 0;
      pixels[i] = ((raw[input + x + 1] ?? 0) + predict(left, up, corner)) & 0xff;
    }
  }
  const at = (x: number, y: number) => {
    const index = (y * width + x) * channels;
    return [pixels[index] ?? 0, pixels[index + 1] ?? 0, pixels[index + 2] ?? 0] as const;
  };
  return { width, height, at };
}
