/**
 * performanceShareImage —— 卡面 DOM → PNG → 触发浏览器下载（ADR-0099 决策 6：出图在客户端，
 * 不建服务端 OG 端点）。
 *
 * 🔴 **这一段只有 e2e 覆盖，没有低层网**：`html-to-image` 依赖真实布局与 canvas，在 jsdom 跑不起来。
 * 别为它造 unit 测试假装测到了——纯函数部分（文件名 / URL）在 `performanceShareTargets.ts` 单测。
 *
 * 两个隐含依赖，改之前先读：
 * 1. **字体**：`skipFonts: true` + 自备只含一个 face 的 `fontEmbedCSS`（见 `shareCardFontEmbed.ts`）。
 *    去掉 `skipFonts` 会让默认逻辑内联全站 33 个 `@font-face`，导出体积炸成数 MB。
 * 2. **币标 CORS**：卡上的币标来自 `assets.sigla.pro`，实测返 `access-control-allow-origin: *`，
 *    故能被内联进 PNG。**改该 CDN 的 CORS 配置会连带打断分享出图**（截出白块）。
 */
import { toPng } from "html-to-image";

/** 出图倍率：高分屏不糊。 */
const PIXEL_RATIO = 2;

/** 卡面 DOM → PNG dataURL。 */
async function renderCardPng(node: HTMLElement): Promise<string> {
  // 动态 import：字体 base64（~410KB）只在用户真打开分享弹窗时下载，不进主 bundle。
  const { loadShareCardFontEmbedCss } = await import("./shareCardFontEmbed");
  const fontEmbedCSS = await loadShareCardFontEmbedCss();
  return toPng(node, { pixelRatio: PIXEL_RATIO, skipFonts: true, fontEmbedCSS });
}

/** 出图并触发浏览器下载（文件名由 `performanceShareImageFileName` 产出）。 */
export async function savePerformanceShareCardImage(
  node: HTMLElement,
  fileName: string,
): Promise<void> {
  const dataUrl = await renderCardPng(node);
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = fileName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}
