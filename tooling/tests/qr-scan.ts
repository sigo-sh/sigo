import type { Locator } from "@playwright/test";
import jsqr from "jsqr";

// 像手机相机一样读页面上画出的二维码：取 SVG 里的深色模块按像素放大、加留白后交给 jsQR 解码，
// 不读页面里的链接文本（桌面与本机浏览器的「添加手机」共用）。

/** 读二维码 SVG 里的深色模块，按像素放大并加留白后交给 jsQR 解码。 */
export async function scanQrCode(qr: Locator): Promise<string> {
  const { size, cells } = await qr.evaluate((svg) => {
    const box = svg.getAttribute("viewBox")?.split(" ").map(Number) ?? [];
    return {
      size: box[2] ?? 0,
      cells: [...svg.querySelectorAll("rect")].map((rect) => [
        Number(rect.getAttribute("x")),
        Number(rect.getAttribute("y")),
      ]),
    };
  });
  const scale = 4;
  const quiet = 4;
  const width = (size + quiet * 2) * scale;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
  for (const [x = 0, y = 0] of cells)
    for (let dy = 0; dy < scale; dy++)
      for (let dx = 0; dx < scale; dx++) {
        const offset = (((y + quiet) * scale + dy) * width + (x + quiet) * scale + dx) * 4;
        pixels[offset] = 0;
        pixels[offset + 1] = 0;
        pixels[offset + 2] = 0;
      }
  // jsqr 是 CommonJS，Node 的默认导入拿到的是 module.exports，函数在其 default 上。
  const decoded = jsqr.default(pixels, width, width);
  if (!decoded) throw new Error("QR code not readable.");
  return decoded.data;
}
