import type { ModelSlot } from "@sigla/agent-tooling";

import type { BotAvatar } from "../value-objects/botAvatar";
import type { TemplateKey } from "../value-objects/enums";

// 三个官方 bot 模板（代码常量，不进库，SIGLA-1648 §1.4）。实例化 = 产出一个 Bot（名字 + 职能说明）
// + 一条预置 Routine + 把相关官方 skill 条目加进所有者库，之后与模板脱钩；`bots.template_version` 只溯源、不回写。
// v2（SIGLA-2494，ADR-0307 §10；绑定方式经 ADR-0370 改为非引用）：模板 = 职能说明 + Routine + 官方 skill 条目。Routine task 只写「何时 + 用哪个 skill
// + 本次范围」，自然语言点名、不写结构化引用；方法正文住官方 skill，Run 经开放目录按需 `read_skill`，跟当前版。
//
// 默认值来源：早报员 / 复盘员 = spec「已裁决」第 4 条；风控巡检 = SIGLA-1644 第 8 条。
// 文案是 en-US 源文（DEFAULT_LOCALE），同时充当 i18n msgid（source-text-as-id，ADR-0012）；
// 按 App locale 翻译后再实例化由装配侧负责。定时触发器的 `tz` 取设备时区，故常量里不带。
//
// 零运行时依赖：本文件经 `.` 门进 mobile——模板卡直接读这里的花费估算，文案的 msgid 也以这里为准（mobile 的 lingui 字面量由单测对齐）。
// 预置 Routine 的触发器归 routines（`TEMPLATE_ROUTINE_TRIGGERS`），HL 授予用 connectors 的缺省（`DEFAULT_HL_GRANT`），组合根与两壳按模板 key 拼上
//（SIG-234，ADR-0327 规则二）。补 tz 并过 schema 的实例化在组合根。

export const TEMPLATE_VERSION = 2;

/**
 * 模板卡的静态花费估算（「约 N 次/天 × 约 K tokens」，SIGLA-1625）。`runsPerDay` 是十进制字符串（每周一次 ≈ 0.14）。口径同用量页：
 * 一次 Run 的输入 + 输出 token（Run 内各次模型调用累计）。
 *
 * K = 稳态（SIGLA-2014 重测，2026-11-06；SIGLA-2494 方法移进官方 skill 后的口径见各模板常量旁注释）：Routine 走窄视图（ADR-0242 §11）后单次调用的输入有界、带满最近 3 次产出即不再涨，故取同一 Routine
 * 连续 5 次 Run 的第 3–5 次均值，向上取整到千。本地 Worker（窄视图代码）+ staging 会话 + 真 DeepSeek BYOK（deepseek-v4-pro）、testnet：
 * 早报员 48.1k / 50.0k / 49.2k，本地没有检索 key（`web_search` 回 `search_unavailable`），沿用 SIGLA-1665 的补偿：一次检索 5 条 × ≤ 1000 字
 * 被后续约 3 步重读，补约 4.5k → 54k；复盘员 32.2k / 32.3k / 32.7k → 33k；风控巡检 28.4k / 28.9k / 29.0k → 29k（命中触发改成定时触发代测，
 * 不带 hits 文本，hits 只有几十 token）。N：两个定时模板按触发器；风控巡检的确定性检查不调 LLM，只有命中才产生 Run，命中边沿触发 + 回差，
 * 取 2 次/天作保守估计。
 *
 * SIGLA-2494 重估（方法正文移进官方 skill，当时按 ADR-0307 §9.3 预载正文计）：每次调用的输入 = 原值 − task 缩短的部分 + 预载正文
 * （官方 skill v1 正文 1,707 / 1,814 / 1,397 字符 ≈ 430 / 455 / 350 token，加预载说明行约 40）。早报员每次调用约 +410 × 约 6 次 ≈ +2.5K
 * → 57k；风控巡检约 +480 × 约 5 次 ≈ +2.4K → 32k；复盘员约 +360 × 约 5 次 ≈ +1.8K → 35k（向上取整到千）。
 * ADR-0370 后 Routine 不再预载钉住正文，改挂开放 Skill 目录（每次调用带目录段）；下面 v2 数字仍是预载口径的保守取值，待 testnet 复测。
 */
export interface TemplateCostEstimate {
  readonly runsPerDay: string;
  readonly tokensPerRun: number;
}

export interface BotTemplate {
  readonly key: TemplateKey;
  readonly version: typeof TEMPLATE_VERSION;
  readonly name: string;
  readonly instructions: string;
  /** 预设头像（稿 `mobile-bot-templates`）；实例化时拷进 bot，之后用户可改。 */
  readonly avatar: BotAvatar;
  readonly costEstimate: TemplateCostEstimate;
  /** 相关的官方 skill key（ADR-0307 §10）：实例化时加进所有者库（范围含新 bot、目录可发现）；Routine 不写引用，只靠 task 自然语言点名。 */
  readonly officialSkills: readonly string[];
  readonly routine: {
    readonly name: string;
    readonly task: string;
    readonly modelSlot: ModelSlot;
  };
}

export const MORNING_BRIEF_TEMPLATE: BotTemplate = {
  key: "morning_brief",
  version: TEMPLATE_VERSION,
  name: "Morning Brief",
  avatar: { shape: "bell", color: "amber" },
  instructions:
    "You are my morning market briefer for Hyperliquid. Be concise and factual, lead with what changed overnight, and flag anything that affects my open positions.",
  costEstimate: { runsPerDay: "1", tokensPerRun: 57_000 },
  officialSkills: ["morning-brief"],
  routine: {
    name: "Daily morning brief",
    task: "Every morning, write my brief with the morning-brief skill. Scope: BTC, ETH, SOL and every coin I hold.",
    modelSlot: "chat",
  },
};

export const RISK_WATCH_TEMPLATE: BotTemplate = {
  key: "risk_watch",
  version: TEMPLATE_VERSION,
  name: "Risk Watch",
  avatar: { shape: "shield", color: "indigo" },
  instructions:
    "You are my risk watcher. When a check fires, explain what was crossed, how close the account is to liquidation, and which positions or open orders are involved. Stay calm and specific.",
  costEstimate: { runsPerDay: "2", tokensPerRun: 32_000 },
  officialSkills: ["risk-check"],
  routine: {
    name: "Account risk watch",
    task: "When a check fires, run the risk-check skill on my whole account and explain the conditions that fired.",
    modelSlot: "check",
  },
};

export const TRADE_REVIEW_TEMPLATE: BotTemplate = {
  key: "trade_review",
  version: TEMPLATE_VERSION,
  name: "Trade Review",
  avatar: { shape: "pie", color: "violet" },
  instructions:
    "You are my weekly trading reviewer. Base every number on my actual fills and account history, and keep observations actionable.",
  costEstimate: { runsPerDay: "0.14", tokensPerRun: 35_000 },
  officialSkills: ["trade-review"],
  routine: {
    name: "Weekly trade review",
    task: "Every Sunday, write my trade review with the trade-review skill. Period: the past 7 days, all coins.",
    modelSlot: "chat",
  },
};

export const BOT_TEMPLATES: readonly BotTemplate[] = [
  MORNING_BRIEF_TEMPLATE,
  RISK_WATCH_TEMPLATE,
  TRADE_REVIEW_TEMPLATE,
];
