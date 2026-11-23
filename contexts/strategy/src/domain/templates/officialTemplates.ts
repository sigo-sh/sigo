// 官方模板（spec §8：人工编写并审核，不经过 AI）。模板只增不删、id 不改，已有版本按 id 找回来源。
// 结构化模板与旧版代码使用同一条沙箱执行路径，并共用黄金回测（goldenBacktest.test.ts）。

import { compileScript } from "../script/compileScript";
import type { ParamDeclaration } from "../signal/dsl";
import { compileStructuredStrategy } from "../structured/compileDefinition";
import type { StructuredStrategyDefinition } from "../structured/definition";
import { STRUCTURED_TEMPLATE_DEFINITIONS } from "./structuredTemplateDefinitions";

interface TemplateMetadata {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

interface CodeTemplate extends TemplateMetadata {
  readonly kind: "code";
  readonly supersededBy: string;
  readonly source: string;
}

interface StructuredTemplate extends TemplateMetadata {
  readonly kind: "structured";
  readonly definition: StructuredStrategyDefinition;
}

export type OfficialTemplate = CodeTemplate | StructuredTemplate;

/** 模板列表（`GET /templates`）的一项：再带参数声明与默认值，不用 AI、不先存版本也能看到能调哪些参数。 */
export type OfficialTemplateListing = OfficialTemplate & {
  readonly source: string;
  readonly params: readonly ParamDeclaration[];
};

const RSI_REVERSION_SOURCE = `// RSI reversion: buy the dip when RSI is oversold, sell once it has recovered.
const length = input.int("RSI length", 14, { minval: 2, maxval: 100 });
const oversold = input.float("Oversold level", 30, { minval: 1, maxval: 50 });
const exitLevel = input.float("Exit level", 50, { minval: 10, maxval: 90 });

const rsi = ta.rsi(close, length);

// RSI drops below the oversold level: buy with half of the equity.
if (ta.crossunder(rsi, oversold)) {
  strategy.entry("long", "long", { qty: 50, qty_type: "percent_of_equity", reason: "RSI crossed below the oversold level" });
}
// RSI climbs back to the exit level: close the position.
if (ta.crossover(rsi, exitLevel)) {
  strategy.close("long", { reason: "RSI recovered to the exit level" });
}
`;

const EMA_TREND_SOURCE = `// EMA trend following: always in the market, on the side of the trend.
const fastLength = input.int("Fast EMA length", 12, { minval: 1, maxval: 200 });
const slowLength = input.int("Slow EMA length", 26, { minval: 2, maxval: 400 });

const fast = ta.ema(close, fastLength);
const slow = ta.ema(close, slowLength);

// The fast EMA crosses above the slow one: go long (an open short is closed first).
if (ta.crossover(fast, slow)) {
  strategy.entry("long", "long", { reason: "Fast EMA crossed above slow EMA" });
}
// The fast EMA crosses below the slow one: go short (an open long is closed first).
if (ta.crossunder(fast, slow)) {
  strategy.entry("short", "short", { reason: "Fast EMA crossed below slow EMA" });
}
`;

const CHANNEL_BREAKOUT_SOURCE = `// Channel breakout (long only): buy when the price breaks above its recent range, sell when it breaks below.
const entryLength = input.int("Entry channel length", 20, { minval: 2, maxval: 500 });
const exitLength = input.int("Exit channel length", 10, { minval: 2, maxval: 500 });
const stopPct = input.float("Stop loss %", 5, { minval: 0.1, maxval: 50 });

// Highest high of the previous entryLength bars and lowest low of the previous exitLength bars
// (the bar that just closed is not included). Until there is enough history these are NaN and nothing trades.
let channelHigh = -Infinity;
for (let i = 1; i <= entryLength; i++) {
  channelHigh = Math.max(channelHigh, high.at(i));
}
let channelLow = Infinity;
for (let i = 1; i <= exitLength; i++) {
  channelLow = Math.min(channelLow, low.at(i));
}

const price = close.at(0);

// Close above the channel high: buy with half of the equity, with a stop loss below this close.
// While the position is open, each new breakout moves the stop to stopPct below the latest breakout close.
if (price > channelHigh) {
  strategy.entry("long", "long", { qty: 50, qty_type: "percent_of_equity", reason: "Close broke above the entry channel high" });
  strategy.exit("stop", "long", { stop: price * (1 - stopPct / 100), reason: "Stop loss below the breakout" });
}
// Close below the exit channel low: the breakout has failed or the trend is over, close the position.
if (price < channelLow) {
  strategy.close("long", { reason: "Close broke below the exit channel low" });
}
`;

const LEGACY_TEMPLATES = [
  {
    id: "rsi-reversion",
    kind: "code",
    supersededBy: "rsi-reversion-structured",
    name: "RSI reversion",
    description:
      "Buys half of equity when RSI dips below the oversold level and exits when RSI recovers.",
    source: RSI_REVERSION_SOURCE,
  },
  {
    id: "ema-trend",
    kind: "code",
    supersededBy: "ema-trend-structured",
    name: "EMA trend following",
    description:
      "Always in the market: long when the fast EMA crosses above the slow EMA, short when it crosses below.",
    source: EMA_TREND_SOURCE,
  },
  {
    // 唐奇安通道突破（海龟法则的简化版）：入场看前 20 根最高价、出场看前 10 根最低价，外加一道固定百分比止损。只做多，
    // 和 RSI 模板一样用一半权益。旧源码用 `.at(n)` 循环，结构化版用回看一根的指标输入，两者都排除信号当根。
    id: "channel-breakout",
    kind: "code",
    supersededBy: "channel-breakout-structured",
    name: "Channel breakout",
    description:
      "Long only: buys half of equity when the close breaks above the highest high of the entry window, with a stop loss below the latest breakout close; exits when the close breaks below the lowest low of the exit window.",
    source: CHANNEL_BREAKOUT_SOURCE,
  },
] satisfies readonly (CodeTemplate & {
  supersededBy: keyof typeof STRUCTURED_TEMPLATE_DEFINITIONS;
})[];

export const OFFICIAL_TEMPLATES: readonly OfficialTemplate[] = [
  ...LEGACY_TEMPLATES.map(({ supersededBy: id, name, description }): StructuredTemplate => ({
    id,
    name,
    description,
    kind: "structured",
    definition: STRUCTURED_TEMPLATE_DEFINITIONS[id],
  })),
  ...LEGACY_TEMPLATES,
];

export function officialTemplate(id: string): OfficialTemplate | undefined {
  return OFFICIAL_TEMPLATES.find((template) => template.id === id);
}

/** 模板是代码常量，列表在一个 isolate 里只算一次。 */
let listing: readonly OfficialTemplateListing[] | null = null;

function templateSource(template: OfficialTemplate): string {
  if (template.kind === "code") return template.source;
  const generated = compileStructuredStrategy(template.definition);
  if (!generated.ok) {
    throw new Error(
      `official template ${template.id} is invalid: ${JSON.stringify(generated.issues)}`,
    );
  }
  return generated.source;
}

/** 参数声明和保存版本时一样从源码静态取（不执行脚本），列表与存出来的版本永远一致。 */
export function listOfficialTemplates(): readonly OfficialTemplateListing[] {
  listing ??= OFFICIAL_TEMPLATES.map((template) => {
    const source = templateSource(template);
    const compiled = compileScript(source, { structured: template.kind === "structured" });
    // 模板过静态校验由单测守着（officialTemplates.test.ts）；这里不过是发版前就该红的编程错误。
    if (!compiled.ok) {
      throw new Error(
        `official template ${template.id} does not compile: ${JSON.stringify(compiled.issues)}`,
      );
    }
    return { ...template, source, params: compiled.params };
  });
  return listing;
}
