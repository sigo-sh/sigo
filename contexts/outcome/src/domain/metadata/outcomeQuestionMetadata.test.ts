import { describe, expect, it } from "vitest";

import { outcomeCategoryIcon, resolveOutcomeQuestionPresentation } from "./outcomeQuestionMetadata";
import type { OutcomeTemplate } from "./outcomeTemplate";

// 模板市场的逐字标题由 OutcomeInfoRepository.title.test.ts 对照官方卡片覆盖（SIGLA-975）。
const NO_TEMPLATES = new Map();

const BINARY_PRICE_TEMPLATE: OutcomeTemplate = {
  id: "binaryPrice",
  name: "{perp} above {threshold} at {time}?",
  role: { kind: "standaloneOutcome", sideNames: ["Yes", "No"] },
  category: "price",
  description: "… metadata=category:price|subCategory:N/A",
  keywords: [
    { name: "perp", hint: "hlPerp" },
    { name: "threshold", hint: "uDecimal" },
    { name: "time", hint: "dateTime" },
  ],
};

/** 两个 hlPerp keyword 的虚构模板：仅用于验证「不唯一 → 不给图标」分支，不对应真实官方模板。 */
const AMBIGUOUS_HLPERP_TEMPLATE: OutcomeTemplate = {
  ...BINARY_PRICE_TEMPLATE,
  id: "ambiguousHlPerp",
  keywords: [
    { name: "perpA", hint: "hlPerp" },
    { name: "perpB", hint: "hlPerp" },
  ],
};

const NO_HLPERP_TEMPLATE: OutcomeTemplate = {
  ...BINARY_PRICE_TEMPLATE,
  id: "noHlPerp",
  keywords: [{ name: "company", hint: "string" }],
};

const SPORTS_CONTEST_TEMPLATE: OutcomeTemplate = {
  id: "sportsContestResult",
  name: "{competition}: {participantA} v {participantB}",
  role: { kind: "question" },
  category: "sports",
  description: "… metadata=category:sports|subCategory:{sport}",
  keywords: [
    { name: "competition", hint: "string" },
    { name: "participantA", hint: "string" },
    { name: "participantB", hint: "string" },
    { name: "sport", hint: "string" },
  ],
};

describe("resolveOutcomeQuestionPresentation", () => {
  it("从 HL description metadata 解析二级分类，N/A 不暴露", () => {
    const sports = resolveOutcomeQuestionPresentation(
      "World Cup: Panama vs Croatia",
      "Resolution details. metadata=category:sports|subCategory:football",
      NO_TEMPLATES,
    );
    expect(sports.name).toBe("World Cup: Panama vs Croatia");
    expect(sports.subCategory).toBe("football");

    const economics = resolveOutcomeQuestionPresentation(
      "June CPI year-over-year",
      "Resolution details. metadata=category:economics|subCategory:N/A",
      NO_TEMPLATES,
    );
    expect(economics.subCategory).toBeUndefined();
  });

  it("把 recurring priceBucket 元数据投影成可读标题、标的图标与 slot", () => {
    const presentation = resolveOutcomeQuestionPresentation(
      "Recurring",
      "class:priceBucket|underlying:BTC|expiry:20260624-0600|priceThresholds:62104,64639|period:1d",
      NO_TEMPLATES,
    );

    expect(presentation.name).toMatch(/^BTC price range on Jun 24 at .+\?$/);
    expect(presentation.icon).toEqual({ kind: "crypto", symbol: "BTC" });
    expect(presentation.slotNameOverrides).toEqual([
      "Below 62104",
      "62104 to 64639",
      "Above 64639",
    ]);
  });

  it("把 recurring priceBinary 的 targetPrice 与 expiry 投影为官方标题格式", () => {
    const presentation = resolveOutcomeQuestionPresentation(
      "Recurring",
      "class:priceBinary|underlying:ZEC|expiry:20260823-0600|targetPrice:260|period:1d",
      NO_TEMPLATES,
    );

    expect(presentation.name).toMatch(/^ZEC above 260 on Aug 23 at .+\?$/);
    expect(presentation.icon).toEqual({ kind: "crypto", symbol: "ZEC" });
  });

  it.each(["20260230-0600", "20261301-0600", "not-a-date"])(
    "expiry %s 无效时不抛错也不伪造日期",
    (expiry) => {
      const resolve = () =>
        resolveOutcomeQuestionPresentation(
          "Recurring",
          `class:priceBucket|underlying:ETH|expiry:${expiry}|priceThresholds:1,2|period:1d`,
          NO_TEMPLATES,
        );

      expect(resolve).not.toThrow();
      expect(resolve().name).toBe("ETH price range?");
    },
  );

  it("非模板、非 recurring 时原样保留问题名", () => {
    const presentation = resolveOutcomeQuestionPresentation(
      "Unknown",
      "plain description",
      NO_TEMPLATES,
    );
    expect(presentation.name).toBe("Unknown");
    expect(presentation.icon).toBeUndefined();
    expect(presentation.slotNameOverrides).toEqual([]);
  });

  it.each([
    ["template:policyRateDecision", "Policy Rate Decision"],
    ["template:", "Outcome question"],
  ])("模板缺失时退回人类化模板 id，不泄漏 template: %s", (name, expectedName) => {
    const presentation = resolveOutcomeQuestionPresentation(name, "", NO_TEMPLATES);

    expect(presentation.name).toBe(expectedName);
  });

  it.each([
    ["kPEPE", "PEPE"],
    ["km:XYZ", "km:XYZ"],
    ["xyz:AAPL", "xyz:AAPL"],
    ["BTC", "BTC"],
  ])(
    "recurring underlying %s 的图标符号归一为 %s（k 前缀去头，km: 与 dex 前缀原样保留）",
    (underlying, expected) => {
      const presentation = resolveOutcomeQuestionPresentation(
        "Recurring",
        `class:priceBinary|underlying:${underlying}|targetPrice:1|period:1d`,
        NO_TEMPLATES,
      );
      expect(presentation.icon).toEqual({ kind: "crypto", symbol: expected });
    },
  );

  it("venue 模板市场（binaryPrice）取唯一 hlPerp keyword 的取值作图标标的", () => {
    const templates = new Map([[BINARY_PRICE_TEMPLATE.id, BINARY_PRICE_TEMPLATE]]);
    const presentation = resolveOutcomeQuestionPresentation(
      "template:binaryPrice",
      "perp:xyz:AAPL|priceDescription:x|seconds:60|threshold:100|time:20260101-0000",
      templates,
    );
    expect(presentation.icon).toEqual({ kind: "crypto", symbol: "xyz:AAPL" });
  });

  it("venue 模板市场的 hlPerp 标的同样去 k 前缀", () => {
    const templates = new Map([[BINARY_PRICE_TEMPLATE.id, BINARY_PRICE_TEMPLATE]]);
    const presentation = resolveOutcomeQuestionPresentation(
      "template:binaryPrice",
      "perp:kPEPE|priceDescription:x|seconds:60|threshold:100|time:20260101-0000",
      templates,
    );
    expect(presentation.icon).toEqual({ kind: "crypto", symbol: "PEPE" });
  });

  it("模板恰好 0 个或 >1 个 hlPerp keyword 时判不出标的，不给图标", () => {
    const templates = new Map([
      [AMBIGUOUS_HLPERP_TEMPLATE.id, AMBIGUOUS_HLPERP_TEMPLATE],
      [NO_HLPERP_TEMPLATE.id, NO_HLPERP_TEMPLATE],
    ]);

    const ambiguous = resolveOutcomeQuestionPresentation(
      "template:ambiguousHlPerp",
      "perpA:BTC|perpB:ETH",
      templates,
    );
    expect(ambiguous.icon).toBeUndefined();

    const none = resolveOutcomeQuestionPresentation("template:noHlPerp", "company:Acme", templates);
    expect(none.icon).toBeUndefined();
  });

  it("模板化 sports question 的 subCategory 取 `{sport}` 占位引用的单个 keyword 取值", () => {
    const templates = new Map([[SPORTS_CONTEST_TEMPLATE.id, SPORTS_CONTEST_TEMPLATE]]);
    const presentation = resolveOutcomeQuestionPresentation(
      "template:sportsContestResult",
      "competition:World Cup|participantA:Belgium|participantB:Egypt|sport:football",
      templates,
    );
    expect(presentation.subCategory).toBe("football");
  });

  it("只需 subCategory 占位引用的那个 keyword 齐，模板其余 keyword 缺值不连带丢 subCategory", () => {
    const templates = new Map([[SPORTS_CONTEST_TEMPLATE.id, SPORTS_CONTEST_TEMPLATE]]);
    const presentation = resolveOutcomeQuestionPresentation(
      "template:sportsContestResult",
      // 只给 sport，competition/participantA/participantB 全缺——真实 mainnet 夹具
      // （sportsContestWinner outcome 6208）就是这种形状。
      "sport:Football",
      templates,
    );
    expect(presentation.subCategory).toBe("Football");
  });

  it("subCategory 占位引用的 keyword 本身缺值时判不出", () => {
    const templates = new Map([[SPORTS_CONTEST_TEMPLATE.id, SPORTS_CONTEST_TEMPLATE]]);
    const presentation = resolveOutcomeQuestionPresentation(
      "template:sportsContestResult",
      "competition:World Cup|participantA:Belgium|participantB:Egypt",
      templates,
    );
    expect(presentation.subCategory).toBeUndefined();
  });
});

describe("outcomeCategoryIcon", () => {
  it("economics 恒给默认图，不看 subCategory", () => {
    expect(outcomeCategoryIcon("economics", undefined)).toEqual({
      kind: "category",
      category: "economics",
      subCategory: undefined,
    });
    expect(outcomeCategoryIcon("economics", "cpi")).toEqual({
      kind: "category",
      category: "economics",
      subCategory: undefined,
    });
  });

  it.each(["football", "basketball", "Football"])(
    "sports 白名单子类 %s 给分类图（大小写不敏感）",
    (subCategory) => {
      expect(outcomeCategoryIcon("sports", subCategory)).toEqual({
        kind: "category",
        category: "sports",
        subCategory: subCategory.toLowerCase(),
      });
    },
  );

  it.each(["soccer", "baseball", undefined])(
    "sports 非白名单子类 %s 不给分类图，壳按 hash 兜底",
    (subCategory) => {
      expect(outcomeCategoryIcon("sports", subCategory)).toBeUndefined();
    },
  );

  it.each(["crypto", "tradfi", "other"] as const)("%s 分类没有分类图标", (category) => {
    expect(outcomeCategoryIcon(category, undefined)).toBeUndefined();
  });
});
