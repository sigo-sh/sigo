/**
 * shareCardFontEmbed —— 分享卡出图时自备的 `fontEmbedCSS`：**只含卡面用到的那一个 face**
 * （Sigla Sans Bold）。
 *
 * 🔴 为什么必须自备：`html-to-image` 默认会扫全站 `@font-face`（本壳 33 个，Sigla Sans 三个 face
 * 各 ~310KB）并全量内联，一张卡能被拖成数 MB。故出图侧走 `skipFonts: true` + 这份手工 CSS。
 *
 * 本模块**只应被动态 `import()`**（见 `performanceShareImage.ts`）：那样这份 ~410KB 的 base64
 * 只在用户真的打开分享弹窗时才下载，不进主 bundle。
 */
import fontUrl from "@/assets/font/Sigla-Sans-Bold.ttf";

function toBase64(bytes: Uint8Array): string {
  // 分块转，避免超长字体二进制把 `String.fromCharCode(...spread)` 的参数栈撑爆。
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** 取回卡面那一个 face 并内联成 `@font-face` CSS（供 `toPng` 的 `fontEmbedCSS`）。 */
export async function loadShareCardFontEmbedCss(): Promise<string> {
  const response = await fetch(fontUrl);
  const bytes = new Uint8Array(await response.arrayBuffer());
  return [
    "@font-face{",
    'font-family:"Sigla Sans";',
    "font-style:normal;",
    "font-weight:700;",
    `src:url(data:font/ttf;base64,${toBase64(bytes)}) format("truetype");`,
    "}",
  ].join("");
}
