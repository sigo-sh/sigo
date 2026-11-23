import { describe, expect, it } from "vitest";

import {
  checkPlatformBlockedTerm,
  GROUP_BLOCKED_TERM_LIMIT,
  groupBlockedTermHit,
  groupTextSkeleton,
  normalizeGroupBlockedTerms,
  parsePlatformBlockedTermEntries,
  platformBlockedTermHit,
  platformBlockedTermHitWith,
  regexHasNestedRepeat,
  validatePlatformBlockedTerms,
} from "./groupBlockedTerms";

describe("屏蔽词归一化与同形字折叠", () => {
  it.each([
    ["全角字母 NFKC", "ＳＥＥＤ ｐｈｒａｓｅ"],
    ["大写", "SEED PHRASE"],
    ["零宽字符", "see\u200bd phrase"],
    ["零宽连接符", "seed\u200dphrase"],
    ["西里尔同形字", "ѕееd phrаse"],
    ["数字形似", "s33d phras3"],
    ["符号形似", "$eed phra$e"],
  ])("%s → 命中 seed phrase", (_label, text) => {
    expect(platformBlockedTermHit(text)).toBe(true);
  });

  it("骨架折叠结果", () => {
    expect(groupTextSkeleton("ＳＩＧ１Ａ\u200b")).toBe("sigla");
    expect(groupTextSkeleton("ѕееd")).toBe("seed");
  });

  it("正常对话不误杀（平台词表）", () => {
    expect(platformBlockedTermHit("BTC looks strong today")).toBe(false);
    expect(platformBlockedTermHit("I sent you a message in the group")).toBe(false);
  });

  it("群词表：字面与 `*` 通配；其他正则字符按字面", () => {
    const terms = ["badword", "scam*link", "c++", "a.b"];
    expect(groupBlockedTermHit("BADWORD", terms)).toBe(true);
    expect(groupBlockedTermHit("scam-then-link", terms)).toBe(true);
    expect(groupBlockedTermHit("c++", terms)).toBe(true);
    // `.` 不当通配：`axb` 不命中。
    expect(groupBlockedTermHit("axb", terms)).toBe(false);
    expect(groupBlockedTermHit("nothing", terms)).toBe(false);
    expect(groupBlockedTermHit("nothing", [])).toBe(false);
  });

  it("群词表整词匹配（SIGLA-2329）：不带 `*` 只命中整词，`*` 表示部分匹配", () => {
    expect(groupBlockedTermHit("pump it", ["pump"])).toBe(true);
    expect(groupBlockedTermHit("PUMP!", ["pump"])).toBe(true);
    expect(groupBlockedTermHit("pumping hard", ["pump"])).toBe(false);
    expect(groupBlockedTermHit("dumpump", ["pump"])).toBe(false);
    expect(groupBlockedTermHit("pump_it", ["pump"])).toBe(false);
    expect(groupBlockedTermHit("pumping hard", ["pump*"])).toBe(true);
    expect(groupBlockedTermHit("pumps", ["pump*"])).toBe(true);
    expect(groupBlockedTermHit("dumpump", ["*pump"])).toBe(true);
    expect(groupBlockedTermHit("dumpumping", ["*pump"])).toBe(false);
    expect(groupBlockedTermHit("dumpumping", ["*pump*"])).toBe(true);
    // 多词短语：两侧整词，中间空格照字面。
    expect(groupBlockedTermHit("get free signals now", ["free signals"])).toBe(true);
    expect(groupBlockedTermHit("carefree signalsx", ["free signals"])).toBe(false);
  });

  it("不分词文字（中文）不加整词边界：句中照常命中", () => {
    expect(groupBlockedTermHit("快来私信我领奖", ["私信我"])).toBe(true);
    // 拉丁词夹在中文里：中文邻居不粘词，仍算整词。
    expect(groupBlockedTermHit("快来rug拉盘", ["rug"])).toBe(true);
    expect(groupBlockedTermHit("快来rugpull", ["rug"])).toBe(false);
  });

  it("群词表也走同形字折叠（s33d 词条命中 seed 文本）", () => {
    expect(groupBlockedTermHit("seed phrase", ["s33d*"])).toBe(true);
  });

  it("词表形状校验：空词 / 全通配 / 超长 / 超 500 条整份拒绝", () => {
    expect(normalizeGroupBlockedTerms(["badword", "badword", " a "])).toEqual({
      ok: true,
      terms: ["badword", "a"],
    });
    expect(normalizeGroupBlockedTerms(["  "])).toEqual({ ok: false, error: "INVALID_TERM" });
    expect(normalizeGroupBlockedTerms(["***"])).toEqual({ ok: false, error: "INVALID_TERM" });
    expect(normalizeGroupBlockedTerms(["a".repeat(201)])).toEqual({
      ok: false,
      error: "INVALID_TERM",
    });
    expect(
      normalizeGroupBlockedTerms(Array.from({ length: GROUP_BLOCKED_TERM_LIMIT + 1 }, () => "x")),
    ).toEqual({ ok: false, error: "TOO_MANY_TERMS" });
  });

  it("平台词条（正则）：可编译、≤ 200、不含嵌套重复、应命中 / 不应命中样例都有且全过（SIGLA-2346）", () => {
    const check = (pattern: string, match: string[], noMatch: string[]) =>
      checkPlatformBlockedTerm({ kind: "regex", pattern, samples: { match, noMatch } }).error;
    expect(
      check(
        "wallet\\s*connect\\s*(support|help\\s*desk)",
        ["Hi, this is WalletConnect support", "walletconnect helpdesk here"],
        ["I use WalletConnect with Rabby"],
      ),
    ).toBeNull();
    expect(check("seed\\s*phrase", [], [])).toBe("MISSING_SAMPLES");
    expect(check("seed\\s*phrase", ["send your seed phrase"], [])).toBe("MISSING_SAMPLES");
    expect(check("wallet\\s*connect\\s*support", ["walletconnect helpdesk here"], ["x"])).toBe(
      "SAMPLE_FAILED",
    );
    expect(check("seed", ["seed"], ["seeds here"])).toBe("SAMPLE_FAILED");
    expect(check("a".repeat(201), ["a"], ["b"])).toBe("PATTERN_TOO_LONG");
    expect(check("wallet\\s*connect\\s*(support|help", ["x"], ["y"])).toBe("INVALID_REGEX");
    expect(check("(wallet\\s*connect\\s*)+(support)+", ["walletconnect support"], ["x"])).toBe(
      "NESTED_REPEAT",
    );
  });

  it("嵌套重复：被量词修饰的分组里还有重复量词才拒；转义与字符类不算", () => {
    expect(regexHasNestedRepeat("(a+)+")).toBe(true);
    expect(regexHasNestedRepeat("(\\s*x)*")).toBe(true);
    expect(regexHasNestedRepeat("(a|b+){2,}")).toBe(true);
    expect(regexHasNestedRepeat("((ab)+c)*")).toBe(true);
    expect(regexHasNestedRepeat("(support)+")).toBe(false);
    expect(regexHasNestedRepeat("claim\\s*(your\\s*)?airdrop")).toBe(false);
    expect(regexHasNestedRepeat("(\\+)+")).toBe(false);
    expect(regexHasNestedRepeat("([a+])+")).toBe(false);
    expect(regexHasNestedRepeat("工单.{0,6}(验证|处理)")).toBe(false);
  });

  it("字面 / 通配不需要样例，按群词表的整词语义命中", () => {
    expect(
      checkPlatformBlockedTerm({ kind: "literal", pattern: "wallet connect support" }).error,
    ).toBeNull();
    expect(checkPlatformBlockedTerm({ kind: "wildcard", pattern: "*" }).error).toBe(
      "EMPTY_PATTERN",
    );
    const entries = [
      {
        kind: "wildcard" as const,
        pattern: "free * airdrop",
        samples: { match: [], noMatch: [] },
        addedBy: "op",
        addedAt: "2026-11-13T00:00:00.000Z",
      },
    ];
    expect(platformBlockedTermHitWith(entries, "FREE token AIRDROP today")).toBe(true);
    expect(platformBlockedTermHitWith(entries, "free airdrops are over")).toBe(false);
  });

  it("保存整份词表：沿用上一版本的词条（加入者不变），新词条严格校验并记加入者", () => {
    const previous = parsePlatformBlockedTermEntries([
      { pattern: "seed\\s*phrase", sample: "seed phrase" },
    ]);
    expect(previous[0]).toMatchObject({
      kind: "regex",
      samples: { match: ["seed phrase"], noMatch: [] },
    });
    const saved = validatePlatformBlockedTerms(
      [previous[0], { kind: "literal", pattern: "wallet connect support" }],
      { previous, operatorId: "op_1", now: "2026-11-13T00:00:00.000Z" },
    );
    expect(saved).toMatchObject({
      ok: true,
      entries: [
        { pattern: "seed\\s*phrase", addedBy: "system" },
        { kind: "literal", pattern: "wallet connect support", addedBy: "op_1" },
      ],
    });
    expect(
      validatePlatformBlockedTerms(
        [{ kind: "regex", pattern: "rug\\s*pull", samples: { match: ["rug pull"], noMatch: [] } }],
        {
          previous,
          operatorId: "op_1",
          now: "2026-11-13T00:00:00.000Z",
        },
      ),
    ).toEqual({ ok: false, error: "MISSING_SAMPLES", pattern: "rug\\s*pull" });
    expect(
      validatePlatformBlockedTerms([{ pattern: "x" }], {
        previous,
        operatorId: "op_1",
        now: "2026-11-13T00:00:00.000Z",
      }),
    ).toEqual({ ok: false, error: "INVALID_PLATFORM_TERM" });
  });
});
