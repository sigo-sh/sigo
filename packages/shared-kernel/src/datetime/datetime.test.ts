import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatClockTime, formatDate, formatDateTime } from "./datetime";

// 站点支持的 17 个 locale。这里刻意**手写一份**而不是 import `@sigla/i18n-locales`：
// shared-kernel 零 workspace 依赖（package.json 只有 SDK / BigNumber / zustand），
// 门面本身也只吃裸 BCP-47 串，不认识「站点支持哪些 locale」这件事。
const LOCALES = [
  "en-US",
  "zh-CN",
  "zh-TW",
  "ko-KR",
  "ja-JP",
  "es-LA",
  "tr-TR",
  "de-DE",
  "fr-FR",
  "it-IT",
  "pt-PT",
  "fil-PH",
  "th-TH",
  "vi-VN",
  "ms-MY",
  "id-ID",
  "ru-RU",
] as const;

// 本地构造 → 本地格式化，round-trip 不受运行机时区影响。month index 5 = 六月。
// 23:30:30 是刻意的：12 小时制会渲成 `11:30:30 PM`，24 小时制渲 `23:30:30`，两者可判。
const EVENING = new Date(2026, 5, 10, 23, 30, 30).getTime();

const NativeDateTimeFormat = Intl.DateTimeFormat;

/**
 * 截下每一次 `new Intl.DateTimeFormat(locale, …)` 的 locale 实参。
 *
 * 🔴 本文件真正要锁住的事实是「**传进去的 locale 串**带 `-u-ca-gregory` / `-u-hc-h23`」，
 * 不只是输出形态：vitest 跑在 Node/V8 上，那里 `{ calendar: "gregory" }` 选项与扩展写法输出
 * 一模一样，而 iOS Hermes 只认扩展（`calendar` 选项静默失效，实测见 SIGLA-645 / SIGLA-656）
 * ⇒ 只断言年份的话，退回选项写法测试照绿、设备上照错。
 */
function captureFormatterLocales(timeZone?: () => string): string[] {
  const captured: string[] = [];
  Intl.DateTimeFormat = new Proxy(NativeDateTimeFormat, {
    construct(target, args: Parameters<typeof NativeDateTimeFormat>) {
      if (typeof args[0] === "string") captured.push(args[0]);
      return Reflect.construct(target, args) as Intl.DateTimeFormat;
    },
    // 门面探测当前时区走的是无实参调用 `Intl.DateTimeFormat().resolvedOptions()`（非 `new`）。
    // 只有要伪造时区漂移的用例传 `timeZone`，其余用例照常走真实现。
    ...(timeZone === undefined
      ? {}
      : {
          apply: () =>
            ({
              resolvedOptions: () => ({ timeZone: timeZone() }),
            }) as unknown as Intl.DateTimeFormat,
        }),
  });
  return captured;
}

// 门面按 `locale@时区` 缓存 formatter 实例，缓存活在模块作用域 ⇒ 每个用例都取一份全新模块，
// 否则「本次构造了几个 formatter」这类断言会被上一个用例的缓存命中吃掉。
async function freshFacade() {
  vi.resetModules();
  return await import("./datetime");
}

afterEach(() => {
  Intl.DateTimeFormat = NativeDateTimeFormat;
});

describe("formatDateTime —— 公历 + 24 小时制钉进 locale 串（SIGLA-656）", () => {
  it.each(LOCALES)("%s 走 -u-ca-gregory-hc-h23 扩展，裸 locale 一次都不构造", async (locale) => {
    const facade = await freshFacade();
    const locales = captureFormatterLocales();

    facade.formatDateTime(EVENING, locale);

    expect(locales).toContain(`${locale}-u-ca-gregory-hc-h23`);
    // 没钉扩展的裸 locale 一次都不该被构造出来，否则「带扩展的那次」可能只是碰巧多出来的一次。
    expect(locales).not.toContain(locale);
  });

  it.each(LOCALES)("%s 渲染公历年份、24 小时制、时分秒到秒", (locale) => {
    const text = formatDateTime(EVENING, locale);

    expect(text).toContain("2026");
    // 时间段恒 `HH:MM:SS`。分隔符不锁死冒号：id-ID 用 `.`（`23.30.30`，Hermes 实测）。
    expect(text).toMatch(/\d{2}[:.]\d{2}[:.]\d{2}/);
    expect(text).toMatch(/23[:.]30[:.]30/);
    expect(text).not.toMatch(/AM|PM/i);
  });

  it("th-TH 走公历不走佛历：年份是 2026 不是 2569", () => {
    // ICU 给 th-TH 的默认历法是佛历 → 不把公历钉死的话同一笔订单显示 2569 年，
    // 与 HL 官方界面差 543 年。金融时间戳只认公历。
    const text = formatDateTime(EVENING, "th-TH");

    expect(text).toContain("2026");
    expect(text).not.toContain("2569");
  });

  it("en-US 走 24 小时制而不是 12 小时制（交易界面时间列定宽）", () => {
    expect(formatDateTime(EVENING, "en-US")).toContain("23:30:30");
    expect(formatDateTime(EVENING, "en-US")).not.toContain("11:30:30");
  });

  it("午夜是 00 不是 24（h23 而非 h24）", () => {
    const midnight = new Date(2026, 5, 10, 0, 5, 6).getTime();

    expect(formatDateTime(midnight, "en-US")).toContain("00:05:06");
  });

  it("不同 locale 产出不同文本（证明真的吃了 locale，而非常量）", () => {
    expect(formatDateTime(EVENING, "zh-CN")).not.toBe(formatDateTime(EVENING, "en-GB"));
  });

  it("zh-CN 年在前、en-GB 日在前（字段顺序跟随 locale）", () => {
    const zh = formatDateTime(EVENING, "zh-CN");
    const en = formatDateTime(EVENING, "en-GB");

    expect(zh.indexOf("2026")).toBeLessThan(zh.indexOf("10"));
    expect(en.indexOf("10")).toBeLessThan(en.indexOf("2026"));
  });

  it("设备本地时区：同一墙钟时间在任何 locale 下都渲染同一时分秒", () => {
    for (const locale of ["zh-CN", "en-GB", "ja-JP"]) {
      expect(formatDateTime(EVENING, locale)).toMatch(/23[:.]30[:.]30/);
    }
  });
});

describe("formatDate —— 日期档（公历，无时间字段）", () => {
  it.each(LOCALES)("%s 走 -u-ca-gregory 扩展，裸 locale 一次都不构造", async (locale) => {
    const facade = await freshFacade();
    const locales = captureFormatterLocales();

    facade.formatDate(EVENING, locale);

    expect(locales).toContain(`${locale}-u-ca-gregory`);
    expect(locales).not.toContain(locale);
  });

  it("th-TH 走公历不走佛历", () => {
    const text = formatDate(EVENING, "th-TH");

    expect(text).toContain("2026");
    expect(text).not.toContain("2569");
  });

  it("只有日期，没有时分秒", () => {
    expect(formatDate(EVENING, "en-US")).not.toMatch(/\d{2}[:.]\d{2}[:.]\d{2}/);
  });
});

describe("formatClockTime —— 只有时分（24 小时制）", () => {
  it("en-US 渲 23:30，不带秒、不带日期、不是 11:30 PM", () => {
    expect(formatClockTime(EVENING, "en-US")).toBe("23:30");
  });

  it("走 -u-hc-h23 扩展", async () => {
    const facade = await freshFacade();
    const locales = captureFormatterLocales();

    facade.formatClockTime(EVENING, "zh-CN");

    expect(locales).toContain("zh-CN-u-ca-gregory-hc-h23");
  });
});

describe("locale 扩展防呆：入参已带 -u- 段", () => {
  // 今天两壳传进来的恒是 17 个不带扩展的常量，但拼串的写法一旦拼错就是非法 locale，得钉住。
  it.each([
    // 已有别的 keyword → 切掉重拼，不另起第二个 `-u-`（`xx-u-a-u-b` 是非法串）
    ["th-TH-u-nu-thai", "th-TH-u-ca-gregory-hc-h23"],
    // 已经点了别的历法 → 公历照样赢，不然就是本票要修的症状本身
    ["th-TH-u-ca-buddhist", "th-TH-u-ca-gregory-hc-h23"],
    // 已经是目标形态 → 幂等
    ["th-TH-u-ca-gregory-hc-h23", "th-TH-u-ca-gregory-hc-h23"],
    // 已经点了 12 小时制 → 被 h23 压掉
    ["en-US-u-hc-h12", "en-US-u-ca-gregory-hc-h23"],
  ])("formatDateTime(%s) 归一到 %s", async (input, expected) => {
    const facade = await freshFacade();
    const locales = captureFormatterLocales();

    facade.formatDateTime(EVENING, input);

    expect(locales).toEqual([expected]);
  });

  it("formatDate 同一套归一规则", async () => {
    const facade = await freshFacade();
    const locales = captureFormatterLocales();

    facade.formatDate(EVENING, "th-TH-u-ca-buddhist");

    expect(locales).toEqual(["th-TH-u-ca-gregory"]);
  });
});

describe("formatter 实例缓存", () => {
  // `Intl.DateTimeFormat` 构造是本文件最贵的一步，而挂单 / 历史列表每行每帧都会调用。
  it("同一 locale 只构造一次 formatter", async () => {
    const facade = await freshFacade();
    const locales = captureFormatterLocales();

    facade.formatDateTime(EVENING, "en-US");
    facade.formatDateTime(EVENING + 1000, "en-US");
    facade.formatDateTime(EVENING + 2000, "en-US");

    expect(locales).toEqual(["en-US-u-ca-gregory-hc-h23"]);
  });

  it("日期档与时间档各自成键，不互相顶包", async () => {
    const facade = await freshFacade();
    const locales = captureFormatterLocales();

    facade.formatDateTime(EVENING, "en-US");
    facade.formatDate(EVENING, "en-US");

    expect(locales).toEqual(["en-US-u-ca-gregory-hc-h23", "en-US-u-ca-gregory"]);
  });
});

describe("缓存键带时区", () => {
  // 🔴 `Intl.DateTimeFormat` 在**构造时**就把系统时区固化进实例：缓存键不带时区的话，用户改了
  // 设备时区（或跨时区飞行）之后整个进程都还在按旧时区渲染。
  let timeZone = "Asia/Shanghai";

  beforeEach(() => {
    timeZone = "Asia/Shanghai";
  });

  it("系统时区变了就重建 formatter", async () => {
    const facade = await freshFacade();
    const constructed = captureFormatterLocales(() => timeZone);

    facade.formatDateTime(EVENING, "en-US");
    timeZone = "America/New_York";
    facade.formatDateTime(EVENING, "en-US");

    expect(constructed).toHaveLength(2);
  });
});

describe("formatChartDate —— 短月日，可选 24 小时时分（SIGLA-1201）", () => {
  it.each(["en-US", "zh-CN", "th-TH"])("%s 短档不带年/秒，纯日期不带时间", async (locale) => {
    const facade = await freshFacade();
    const locales = captureFormatterLocales();
    const date = facade.formatChartDate(EVENING, locale, { withTime: false });
    const time = facade.formatChartDate(EVENING, locale, { withTime: true });
    expect(date).toBe(
      new NativeDateTimeFormat(`${locale}-u-ca-gregory`, {
        month: "short",
        day: "numeric",
      }).format(EVENING),
    );
    expect(time).toBe(
      new NativeDateTimeFormat(`${locale}-u-ca-gregory-hc-h23`, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(EVENING),
    );
    expect(date).not.toMatch(/2026|2569|\d{2}[:.]\d{2}/);
    expect(time).toMatch(/23[:.]30/);
    expect(time).not.toMatch(/2026|2569|23[:.]30[:.]30|AM|PM/);
    expect(locales).toEqual([`${locale}-u-ca-gregory`, `${locale}-u-ca-gregory-hc-h23`]);
  });

  it("午夜使用 00，已有 Unicode 扩展仍被归一", async () => {
    const facade = await freshFacade();
    const locales = captureFormatterLocales();
    expect(
      facade.formatChartDate(new Date(2026, 5, 10, 0, 5).getTime(), "en-US-u-hc-h12", {
        withTime: true,
      }),
    ).toContain("00:05");
    facade.formatChartDate(EVENING, "th-TH-u-ca-buddhist", { withTime: false });
    expect(locales).toEqual(["en-US-u-ca-gregory-hc-h23", "th-TH-u-ca-gregory"]);
  });

  it.each([false, true])("新短档先调用=%s：四档交错复用且旧日期/秒档不变", async (shortFirst) => {
    const facade = await freshFacade();
    const locales = captureFormatterLocales();
    const calls = [
      () => facade.formatDateTime(EVENING, "th-TH"),
      () => facade.formatDate(EVENING, "th-TH"),
      () => facade.formatChartDate(EVENING, "th-TH", { withTime: true }),
      () => facade.formatChartDate(EVENING, "th-TH", { withTime: false }),
    ];
    for (const call of shortFirst ? [...calls].reverse() : calls) call();
    expect(facade.formatDateTime(EVENING, "th-TH")).toBe(
      new NativeDateTimeFormat("th-TH-u-ca-gregory-hc-h23", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(EVENING),
    );
    expect(facade.formatDate(EVENING, "th-TH")).toBe(
      new NativeDateTimeFormat("th-TH-u-ca-gregory", { dateStyle: "medium" }).format(EVENING),
    );
    expect(facade.formatChartDate(EVENING, "th-TH", { withTime: true })).not.toMatch(
      /2026|2569|23[:.]30[:.]30/,
    );
    expect(facade.formatChartDate(EVENING, "th-TH", { withTime: false })).not.toMatch(
      /2026|2569|\d{2}[:.]\d{2}/,
    );
    expect(locales).toHaveLength(4);
  });
});
