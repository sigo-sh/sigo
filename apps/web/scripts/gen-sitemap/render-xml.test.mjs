import { describe, expect, it } from "vitest";

import { LANDING_READY_LOCALES } from "@sigla/i18n-locales/manifest";

import { LOCALES, ORIGIN } from "./config.mjs";
import { renderAll } from "./render-xml.mjs";

const PAIRS = { perpetuals: ["BTC-USDC"], spot: ["HYPE-USDC"] };
const LASTMOD = "2026-01-01";

/** @param {string} name */
function fileNamed(name) {
  const file = renderAll(PAIRS, LASTMOD).find((f) => f.name === name);
  if (!file) throw new Error(`没有生成 ${name}`);
  return file.content;
}

/** @param {string} content */
function locsOf(content) {
  return [...content.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
}

describe("sitemap 渲染", () => {
  // 🔴 单段 `/{locale}` 已经全部归 landing 发布面（ADR-0105）：landing-ready 的由
  // `sitemap-root.xml` 声明，其余被 `apps/web/worker.ts` 302 回 `/`。任何一份
  // `sitemap-{locale}.xml` 再出一条 locale 根，就是拿 priority 1.0 声明一个未发布 locale。
  it.each(LOCALES)("sitemap-%s.xml 不声明 locale 根", (locale) => {
    expect(locsOf(fileNamed(`sitemap-${locale}.xml`))).not.toContain(`${ORIGIN}/${locale}`);
  });

  it("sitemap-root.xml 逐字覆盖发布清单，且默认 locale 落裸根", () => {
    expect(locsOf(fileNamed("sitemap-root.xml"))).toEqual(
      LANDING_READY_LOCALES.map((locale) =>
        locale === "en-US" ? `${ORIGIN}/` : `${ORIGIN}/${locale}`,
      ),
    );
  });

  it("未发布的 landing locale 一个都不出现在整套 sitemap 里", () => {
    const unpublished = LOCALES.filter((locale) => !LANDING_READY_LOCALES.includes(locale));
    // 空集 = 本断言失活：发布清单一旦覆盖全部 locale，这条要跟着删而不是静默恒绿。
    expect(unpublished.length).toBeGreaterThan(0);

    const allLocs = renderAll(PAIRS, LASTMOD).flatMap((file) => locsOf(file.content));
    for (const locale of unpublished) {
      expect(allLocs).not.toContain(`${ORIGIN}/${locale}`);
    }
  });
});
