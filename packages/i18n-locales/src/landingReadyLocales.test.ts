import { describe, expect, it } from "vitest";

import {
  DEFAULT_LOCALE,
  isLandingReadyLocale,
  LANDING_READY_LOCALES,
  servesOwnLanding,
  SUPPORTED_LOCALES,
} from "./index";

describe("Landing-ready locale registry", () => {
  it("当前发布 en-US 与 zh-CN，且每项都属于 Supported Locale", () => {
    expect(LANDING_READY_LOCALES).toEqual(["en-US", "zh-CN"]);
    expect(LANDING_READY_LOCALES.every((locale) => SUPPORTED_LOCALES.includes(locale))).toBe(true);
  });

  it("默认 locale 恒在清单里——`/` 是英文 canonical 与 x-default（ADR-0105 决策 3）", () => {
    expect(LANDING_READY_LOCALES).toContain(DEFAULT_LOCALE);
  });

  it("servesOwnLanding 与 isLandingReadyLocale 只在默认 locale 上分叉", () => {
    // `/en-US` 不返回产物而是 308 回 `/`：资格有、产物没有。
    expect(isLandingReadyLocale(DEFAULT_LOCALE)).toBe(true);
    expect(servesOwnLanding(DEFAULT_LOCALE)).toBe(false);

    expect(servesOwnLanding("zh-CN")).toBe(true);
    // Supported 但未 landing-ready，以及压根不支持的串，两条判据都得说不。
    expect(isLandingReadyLocale("ja-JP")).toBe(false);
    expect(servesOwnLanding("ja-JP")).toBe(false);
    expect(servesOwnLanding("xx-YY")).toBe(false);
    expect(servesOwnLanding(undefined)).toBe(false);
  });
});

/**
 * `/manifest` 门（纯 JS，给**被 node 直接执行**的消费方：prerender 页表 / 产物 guard / sitemap）
 * 是把本文件的声明**读出来**的，不是抄一份。本用例就是那条「读得对不对」的闸：
 * 数组字面量换个写法（多行 / 带注释 / 改名）而解析器没跟上，这里立刻红——
 * 否则 Node 侧三个消费方会拿着一份坏清单继续跑，产物 guard 会静默退化成摆设。
 */
describe("`/manifest` 门与 `.` 门同源", () => {
  it("解析出的清单与 TS 声明逐字相等", async () => {
    const manifest = await import("./manifest.mjs");

    expect(manifest.LANDING_READY_LOCALES).toEqual([...LANDING_READY_LOCALES]);
    expect(manifest.DEFAULT_LOCALE).toBe(DEFAULT_LOCALE);
    // 译文质量闸不带参数时按这一份审 locale（SIGLA-532）。解析漏一门语言 = 那门语言裸奔，
    // 而闸照样打印绿，所以这条得和上面两条一样钉住。
    expect(manifest.SUPPORTED_LOCALES).toEqual([...SUPPORTED_LOCALES]);
  });
});
