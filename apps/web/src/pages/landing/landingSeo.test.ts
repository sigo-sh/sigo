import { setupI18n } from "@lingui/core";
import { generateMessageId } from "@lingui/message-utils/generateMessageId";

import { DEFAULT_LOCALE, LANDING_READY_LOCALES } from "@sigla/i18n-locales";

import {
  buildLandingHead,
  landingOgImageUrl,
  landingPath,
  landingUrl,
  SITE_ORIGIN,
} from "./landingSeo";

const TITLE_SOURCE = "Sigla — Your personal trading agent";

/**
 * 真 catalog 进不了 vitest 模块图（`landingRenderMessages.ts` 头注），故喂一份假的验接线。
 * 🔴 运行时 catalog 按 msgid **哈希**建键（`generateMessageId`），拿源文本当键会静默回落英文——
 * 那正好是本文件要证「head 真的换了 locale」时最容易假绿的一处。
 */
function fakeI18n(locale: string, title: string) {
  return setupI18n({
    locale,
    messages: { [locale]: { [generateMessageId(TITLE_SOURCE)]: title } },
  });
}

function contentOf(head: ReturnType<typeof buildLandingHead>, key: string, value: string) {
  return head.meta.find((entry) => (entry as Record<string, string>)[key] === value);
}

describe("landing 的 URL / 分享图派生", () => {
  it("默认 locale 落裸根，其余各占单段 root", () => {
    expect(landingPath(DEFAULT_LOCALE)).toBe("/");
    expect(landingUrl(DEFAULT_LOCALE)).toBe(`${SITE_ORIGIN}/`);
    expect(landingPath("zh-CN")).toBe("/zh-CN");
    expect(landingUrl("zh-CN")).toBe(`${SITE_ORIGIN}/zh-CN`);
  });

  it("分享图逐 locale 一张——headline 是位图上的字，抓取器不会替换", () => {
    expect(landingOgImageUrl(DEFAULT_LOCALE)).toBe(`${SITE_ORIGIN}/og-image.png`);
    expect(landingOgImageUrl("zh-CN")).toBe(`${SITE_ORIGIN}/og-image-zh-CN.png`);
    // 每个 locale 一个唯一 URL：复用同一张图就是「中文页面分享出去仍是英文主张」。
    const images = new Set(LANDING_READY_LOCALES.map(landingOgImageUrl));
    expect(images.size).toBe(LANDING_READY_LOCALES.length);
  });
});

describe("landing head 逐 locale 派生", () => {
  it("title / og / twitter 全取当前 locale 的译文，不是源文案", () => {
    const head = buildLandingHead("zh-CN", fakeI18n("zh-CN", "Sigla — 你的个人交易 Agent"));

    expect(head.meta[0]).toEqual({ title: "Sigla — 你的个人交易 Agent" });
    expect(contentOf(head, "property", "og:title")).toBeDefined();
    expect(head.meta).toContainEqual({
      property: "og:title",
      content: "Sigla — 你的个人交易 Agent",
    });
    expect(head.meta).toContainEqual({
      name: "twitter:title",
      content: "Sigla — 你的个人交易 Agent",
    });
    expect(head.meta).toContainEqual({ property: "og:locale", content: "zh_CN" });
  });

  it("canonical 恒自指，og:url / og:image 跟着同一个 locale 走", () => {
    for (const locale of LANDING_READY_LOCALES) {
      const head = buildLandingHead(locale, fakeI18n(locale, "…"));

      expect(head.links).toContainEqual({ rel: "canonical", href: landingUrl(locale) });
      expect(head.meta).toContainEqual({ property: "og:url", content: landingUrl(locale) });
      expect(head.meta).toContainEqual({
        property: "og:image",
        content: landingOgImageUrl(locale),
      });
    }
  });

  it("hreflang 集合 = 发布清单本身 + x-default 指默认 locale，且两个 landing 逐字相同", () => {
    const alternatesOf = (locale: (typeof LANDING_READY_LOCALES)[number]) =>
      buildLandingHead(locale, fakeI18n(locale, "…"))
        .links.filter((link) => link.rel === "alternate")
        .map((link) => `${(link as { hreflang: string }).hreflang} ${link.href}`);

    const expected = [
      ...LANDING_READY_LOCALES.map((locale) => `${locale} ${landingUrl(locale)}`),
      `x-default ${landingUrl(DEFAULT_LOCALE)}`,
    ];
    for (const locale of LANDING_READY_LOCALES) {
      expect(alternatesOf(locale)).toEqual(expected);
    }
  });

  it("声明的 hreflang 集合不含清单之外的 locale——声明了却没产物就是把爬虫送进 404", () => {
    const head = buildLandingHead(DEFAULT_LOCALE, fakeI18n(DEFAULT_LOCALE, "…"));
    const declared = head.links
      .filter((link) => link.rel === "alternate")
      .map((link) => (link as { hreflang: string }).hreflang)
      .filter((hreflang) => hreflang !== "x-default");

    expect(declared).toEqual([...LANDING_READY_LOCALES]);
  });
});
