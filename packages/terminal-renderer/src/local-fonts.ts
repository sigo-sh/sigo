import { LOCAL_FONT_MAX_BYTES } from "./contract.ts";
import type { RendererLocalFont } from "./contract.ts";

// 本机字体（SIGO-184）：渲染器的字体栈用 Rust 整形、光栅，要拿到字体文件的字节。Chromium 的
// `queryLocalFonts` 能读本机字体，但要「本地字体」权限：这里只在权限已经是 granted 时读，不主动弹授权框；
// 读不到（WebKit 没有这个接口、没授权）时，渲染模块用内置 JetBrains Mono，用户选的本机字体交给浏览器字体栈画。
//
// 读哪些：CSS 字体族列表里第一个族（用户选的字体，随包 / 通用族名除外）的各个样式，加一套 Nerd Font 图标
// 字体（优先 Symbols Nerd Font Mono）当回退。中日韩与 emoji 字体动辄几十上百 MB，不读，交给浏览器字体栈。

/** 把 CSS font-family 列表拆成族名（去引号、去空白、小写比较）。 */
export function fontFamilies(fontFamily: string): string[] {
  return fontFamily
    .split(",")
    .map((name) =>
      name
        .trim()
        .replace(/^["']|["']$/g, "")
        .toLowerCase(),
    )
    .filter(Boolean);
}

/** `queryLocalFonts` 返回的一项里用到的部分。 */
export interface LocalFontCandidate {
  readonly family: string;
  readonly style: string;
  readonly postscriptName: string;
  blob(): Promise<Blob>;
}

/** 内置字体（或通用族名）能画的族：不用去读本机字体。 */
const BUILTIN_FAMILIES = new Set([
  "jetbrains mono",
  "jetbrains mono variable",
  "monospace",
  "ui-monospace",
  "sans-serif",
  "serif",
  "system-ui",
  "-apple-system",
]);

/** 一套字体最多读这么多个样式（常规、粗、斜、粗斜）。 */
const STYLES_PER_FAMILY = 4;
/** 一次交给渲染模块的字节总量上限。 */
const TOTAL_MAX_BYTES = 64 * 1024 * 1024;

/** 样式名（"Bold Italic"、"SemiBold"、"Oblique"…）换成 1 粗体、2 斜体位；Light / Thin 这类细体返回 undefined（不用）。 */
export function styleBits(style: string): number | undefined {
  const name = style.toLowerCase();
  const italic = /italic|oblique/.test(name) ? 2 : 0;
  if (
    /thin|hairline|extralight|ultralight|light|medium|semibold|demibold|extrabold|ultrabold|black|heavy/.test(
      name,
    )
  ) {
    // 只取常规与粗体两档，与终端的粗体属性一一对应。
    return undefined;
  }
  return (/bold/.test(name) ? 1 : 0) | italic;
}

/** 从候选里挑要读的字体（纯函数）：主字体族的四个样式，加一套 Nerd Font 回退的常规体。 */
export function chooseLocalFonts<T extends LocalFontCandidate>(
  candidates: readonly T[],
  fontFamily: string,
): { readonly font: T; readonly family: string; readonly style: number }[] {
  const chosen: { font: T; family: string; style: number }[] = [];
  const take = (family: string, limit: number) => {
    const seen = new Set<number>();
    for (const font of candidates) {
      if (font.family.toLowerCase() !== family) continue;
      const style = styleBits(font.style);
      if (style === undefined || seen.has(style)) continue;
      seen.add(style);
      chosen.push({ font, family, style });
      if (seen.size >= limit) return;
    }
  };
  const primary = fontFamilies(fontFamily)[0];
  if (primary && !BUILTIN_FAMILIES.has(primary)) take(primary, STYLES_PER_FAMILY);
  const nerd =
    candidates.find((font) => font.family.toLowerCase() === "symbols nerd font mono") ??
    candidates.find((font) => /nerd font/i.test(font.family) && styleBits(font.style) === 0);
  const nerdFamily = nerd?.family.toLowerCase();
  if (nerdFamily && nerdFamily !== primary) take(nerdFamily, 1);
  return chosen;
}

interface LocalFontsWindow {
  queryLocalFonts?: () => Promise<LocalFontCandidate[]>;
}

async function permitted(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({
      name: "local-fonts" as PermissionName,
    });
    return status.state === "granted";
  } catch {
    // 不认识这个权限名的浏览器：当作没有授权。
    return false;
  }
}

/** 读本机字体文件；没有接口、没有授权或读失败时返回空数组（渲染模块照常用内置字体）。 */
export async function readLocalFonts(fontFamily: string): Promise<RendererLocalFont[]> {
  const query = (window as unknown as LocalFontsWindow).queryLocalFonts;
  if (typeof query !== "function" || !(await permitted())) return [];
  let candidates: LocalFontCandidate[];
  try {
    candidates = await query.call(window);
  } catch {
    // 用户撤销了授权等：按没有本机字体处理。
    return [];
  }
  const out: RendererLocalFont[] = [];
  let total = 0;
  for (const { font, family, style } of chooseLocalFonts(candidates, fontFamily)) {
    try {
      const blob = await font.blob();
      if (
        blob.size === 0 ||
        blob.size > LOCAL_FONT_MAX_BYTES ||
        total + blob.size > TOTAL_MAX_BYTES
      )
        continue;
      total += blob.size;
      out.push({ family, style, data: await blob.arrayBuffer() });
    } catch {
      // 个别字体读不出来：跳过，其余照常。
    }
  }
  return out;
}
