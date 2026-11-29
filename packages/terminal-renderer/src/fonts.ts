import type { RendererFontFace } from "./contract.ts";

// Worker 有自己的字体集：页面用 @font-face 随包的 Web 字体（JetBrains Mono）在 Worker 里不存在，
// 字形会按回退字体光栅。这里从页面样式表里找出终端字体族的 @font-face，交给 Worker 再登记一次。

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

/** `src` 里的相对 url() 按样式表地址解析成绝对地址（Worker 的基准地址是 Worker 脚本，不是样式表）。 */
export function absoluteSource(source: string, base: string): string {
  return source.replace(
    /url\(\s*(["']?)([^"')]+)\1\s*\)/g,
    (_match, _quote: string, url: string) => {
      try {
        return `url("${new URL(url, base).href}")`;
      } catch {
        return `url("${url}")`;
      }
    },
  );
}

function rulesOf(sheet: CSSStyleSheet): CSSRule[] {
  try {
    return [...sheet.cssRules];
  } catch {
    // 跨源样式表读不了规则：里面的字体本来也不归终端用。
    return [];
  }
}

function collect(
  rules: readonly CSSRule[],
  base: string,
  wanted: Set<string>,
  out: RendererFontFace[],
) {
  for (const rule of rules) {
    if (rule instanceof CSSFontFaceRule) {
      const style = rule.style;
      const family = style
        .getPropertyValue("font-family")
        .trim()
        .replace(/^["']|["']$/g, "");
      const source = style.getPropertyValue("src").trim();
      if (!family || !source || !wanted.has(family.toLowerCase())) continue;
      const optional = (name: string) => style.getPropertyValue(name).trim() || undefined;
      const weight = optional("font-weight");
      const fontStyle = optional("font-style");
      const stretch = optional("font-stretch");
      const unicodeRange = optional("unicode-range");
      out.push({
        family,
        source: absoluteSource(source, base),
        ...(weight && { weight }),
        ...(fontStyle && { style: fontStyle }),
        ...(stretch && { stretch }),
        ...(unicodeRange && { unicodeRange }),
      });
    } else if (rule instanceof CSSGroupingRule) {
      collect([...rule.cssRules], base, wanted, out);
    }
  }
}

/** 页面里属于这个字体族列表的 @font-face（最多 64 条，超出的丢掉）。 */
export function pageFontFaces(fontFamily: string): RendererFontFace[] {
  if (typeof document === "undefined") return [];
  const wanted = new Set(fontFamilies(fontFamily));
  const out: RendererFontFace[] = [];
  for (const sheet of document.styleSheets) {
    collect(rulesOf(sheet), sheet.href ?? document.baseURI, wanted, out);
  }
  return out.slice(0, 64);
}
