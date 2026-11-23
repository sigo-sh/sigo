// 🔒 全产品不出现「实时」（SIGLA-1644 / 1661）：条件 Routine 按检查间隔判定，文案只说「每 N 分钟检查一次」。扫全部语言的
// catalog（源文 + 译文），任一处出现「实时 / 實時 / real-time / リアルタイム / 실시간」即红；繁中另查「即時」（日文「即時約定」
// 是 IOC 的「立即」，不在此列）。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const LOCALES_DIR = join(__dirname, "../../platform/i18n/locales");
const REAL_TIME = /实时|實時|real[- ]?time|リアルタイム|실시간/i;
const REAL_TIME_ZH_TW = /即時/;

describe("i18n catalog 不说「实时」", () => {
  const locales = readdirSync(LOCALES_DIR);

  it("catalog 齐全（防目录挪了用例空转）", () => {
    expect(locales).toEqual(expect.arrayContaining(["en-US", "zh-CN", "zh-TW"]));
  });

  it.each(locales)("%s", (locale) => {
    const catalog = readFileSync(join(LOCALES_DIR, locale, "messages.po"), "utf8");
    const hits = catalog
      .split("\n")
      .filter(
        (line) =>
          /^(msgid|msgstr)/.test(line) &&
          (REAL_TIME.test(line) || (locale === "zh-TW" && REAL_TIME_ZH_TW.test(line))),
      );
    expect(hits).toEqual([]);
  });
});
