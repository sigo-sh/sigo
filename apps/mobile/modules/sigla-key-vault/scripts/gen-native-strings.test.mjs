import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "@sigla/i18n-locales/manifest";

import {
  build,
  KOTLIN_OUTPUT,
  readCatalogs,
  renderKotlin,
  renderSwift,
  SWIFT_OUTPUT,
  validateCatalogs,
} from "./gen-native-strings.mjs";

const MOBILE_DIR = join(import.meta.dirname, "..", "..", "..");

function catalogs() {
  return structuredClone(readCatalogs());
}

function expectInvalid(mutate, message) {
  const copy = catalogs();
  mutate(copy);
  expect(() => validateCatalogs(copy, SUPPORTED_LOCALES, DEFAULT_LOCALE)).toThrow(message);
}

describe("native-signing 源头目录", () => {
  it("全部受支持 locale 结构与源 locale 逐 key 相等", () => {
    expect(() => validateCatalogs(catalogs(), SUPPORTED_LOCALES, DEFAULT_LOCALE)).not.toThrow();
  });

  it("入库的 Swift / Kotlin 生成物与源头一致（CI native-strings:check 的同一判据）", async () => {
    const outputs = new Map(await build());
    expect(readFileSync(SWIFT_OUTPUT, "utf8")).toBe(outputs.get(SWIFT_OUTPUT));
    expect(readFileSync(KOTLIN_OUTPUT, "utf8")).toBe(outputs.get(KOTLIN_OUTPUT));
  });

  it("译文没有照抄英文源（zh-TW 等手填 locale 至少标题不同于 en-US）", () => {
    const all = catalogs();
    for (const locale of SUPPORTED_LOCALES.filter((tag) => tag !== DEFAULT_LOCALE)) {
      expect(all[locale].strings.confirm, locale).not.toBe(all[DEFAULT_LOCALE].strings.confirm);
    }
  });
});

describe("validateCatalogs 拒坏目录", () => {
  it("少一个 locale 文件", () => {
    expectInvalid((all) => delete all["zh-TW"], "缺 key：zh-TW");
  });

  it("多一个不受支持的 locale", () => {
    expectInvalid((all) => (all["xx-XX"] = all["en-US"]), "多出 key");
  });

  it("某 locale 缺固定文案 / 共享字段 / 动作 / 动作级覆盖", () => {
    expectInvalid((all) => delete all["ja-JP"].strings.confirm, "ja-JP.strings 缺 key：confirm");
    expectInvalid((all) => delete all["ja-JP"].fields.nonce, "ja-JP.fields 缺 key：nonce");
    expectInvalid(
      (all) => delete all["ja-JP"].actions["HyperliquidTransaction:ApproveAgent"],
      "ja-JP.actions 缺 key",
    );
    expectInvalid(
      (all) => delete all["ja-JP"].actions["HyperliquidTransaction:Withdraw"].fields.destination,
      "缺 key：destination",
    );
  });

  it("某 locale 多出源头没有的 key", () => {
    expectInvalid((all) => (all["de-DE"].strings.extra = "x"), "de-DE.strings 多出 key");
  });

  it("空串 / 首尾空白 / 占位符 / 格式说明符 / 控制字符", () => {
    expectInvalid((all) => (all["fr-FR"].strings.cancel = ""), "为空");
    expectInvalid((all) => (all["fr-FR"].strings.cancel = " Annuler"), "首尾有空白");
    expectInvalid((all) => (all["fr-FR"].strings.cancel = "{x}"), "占位符");
    expectInvalid((all) => (all["fr-FR"].strings.cancel = "100%"), "占位符");
    expectInvalid((all) => (all["fr-FR"].strings.cancel = "$x"), "占位符");
    expectInvalid((all) => (all["fr-FR"].strings.cancel = "a\nb"), "控制字符");
  });

  it("动作级覆盖了不存在的共享字段（拼错字段名）", () => {
    expectInvalid(
      (all) => (all["en-US"].actions["HyperliquidTransaction:SpotSend"].fields.amout = "Amount"),
      "覆盖了不存在的共享字段",
    );
  });

  it("动作名含会破坏字符串字面量的字符", () => {
    expectInvalid((all) => {
      for (const locale of SUPPORTED_LOCALES) {
        all[locale].actions["bad$name"] = all[locale].actions["hypeToCore"];
      }
    }, "含非法字符");
  });

  it("固定文案 key 不是合法标识符", () => {
    expectInvalid((all) => {
      for (const locale of SUPPORTED_LOCALES) all[locale].strings["bad-key"] = "x";
    }, "lowerCamelCase");
  });
});

describe("生成物形态", () => {
  const all = catalogs();
  const swift = renderSwift(all, SUPPORTED_LOCALES, DEFAULT_LOCALE);
  const kotlin = renderKotlin(all, SUPPORTED_LOCALES, DEFAULT_LOCALE);

  it("只有不可变常量：没有 var、没有 setter（JS 没有可改文案的落点）", () => {
    expect(swift).not.toMatch(/\bvar\b/);
    expect(kotlin).not.toMatch(/\bvar\b/);
    expect(kotlin).not.toMatch(/mutable/i);
  });

  it("每个 locale 一个全参数构造调用", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const [language, ...rest] = locale.split("-");
      expect(swift).toContain(
        `  static let ${language}${rest.join("").toUpperCase()} = NativeSigningStrings(`,
      );
      expect(kotlin).toContain(
        `    val ${locale.toUpperCase().replaceAll("-", "_")} = NativeSigningStrings(`,
      );
    }
  });

  it("非 ASCII 一律转义：注释之外的代码行纯 ASCII", () => {
    const code = (out) => out.split("\n").filter((line) => !/^\s*(\/\/|\/\*\*)/.test(line));
    for (const out of [swift, kotlin]) {
      expect(code(out).filter((line) => !/^[\x20-\x7e]*$/.test(line))).toEqual([]);
    }
    expect(swift).toContain("\\u{2192}");
    expect(kotlin).toContain("\\u2192");
  });

  it("繁体中文 / 简体中文的系统标签别名进回落表", () => {
    for (const out of [swift, kotlin]) {
      expect(out).toMatch(/"zh-hant"(:| to) "zh-TW"/);
      expect(out).toMatch(/"zh-hk"(:| to) "zh-TW"/);
      expect(out).toMatch(/"zh"(:| to) "zh-CN"/);
      expect(out).toMatch(/"es"(:| to) "es-LA"/);
    }
  });
});

describe("JS 运行时与原生确认面文案隔离", () => {
  function sourceFiles(dir) {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sourceFiles(path);
      return /\.(ts|tsx|js|jsx|mjs)$/.test(name) ? [path] : [];
    });
  }

  it("app / src / 金库 JS 门都不引用源头目录或生成物", () => {
    const roots = ["app", "src", "modules/sigla-key-vault/src"].map((dir) => join(MOBILE_DIR, dir));
    const offenders = roots
      .flatMap(sourceFiles)
      .filter((file) => /native-signing|NativeSigningStrings/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
