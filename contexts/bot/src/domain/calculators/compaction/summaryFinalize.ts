// 摘要校验（ADR-0242 §5，SIGLA-2007）：模型产出 → 整份作废 / 只删该行 / 只拒该条约束。
//
// 数字只能来自用户消息或写动作回执（加上已校验过的上一版摘要与账本原话），助手的话和读结果不算来源。
// 地址 / 链接 / 域名的来源是整段序列化输入：污染 Run 的助手正文与网页内容在序列化时已隔离，剩下的都不是攻击者选的。
// 作废时账本不动，调用方走降级格式（`degradedSummary`）。
import { containsUntrustedContent } from "@sigla/agent-tooling";

import {
  applyConstraintChanges,
  NONE_LINE,
  renderConstraintLedger,
  type ConstraintChangeResult,
  type ConstraintLedger,
} from "./constraintLedger";
import type { SummaryInput } from "./summaryInput";
import {
  SUMMARY_BODY_SECTIONS,
  SUMMARY_CHANGES_SECTION,
  SUMMARY_SECTION_CAPS,
  type SummaryBodySection,
} from "./summaryPrompt";

export type SummaryInvalidCode =
  /** 输出被截断（finish ≠ stop）。 */
  | "truncated"
  /** 含 untrusted 包装标记。 */
  | "untrusted_marker"
  /** 缺段（空输出、乱码同属此类）。 */
  | "missing_section"
  /** 出现来源里没有的地址、链接或域名。 */
  | "unknown_reference";

export type SummaryLineRule =
  | "no_date"
  /** 实时词（现价 / 权益 / 余额 …）后带数字。 */
  | "live_word"
  /** 交易记录行没有回执 oid。 */
  | "trade_no_oid"
  | "number_unsourced"
  /** 超条数上限（按日期排序后删最旧的）。 */
  | "over_cap";

export type SummaryFinalizeResult =
  | {
      readonly status: "invalid";
      readonly reasons: readonly { readonly code: SummaryInvalidCode; readonly detail: string }[];
    }
  | {
      readonly status: "accepted";
      /** 摘要正文（三段，空段写「无」），不含账本。 */
      readonly body: string;
      readonly ledger: ConstraintLedger;
      readonly stripped: readonly {
        readonly section: SummaryBodySection;
        readonly rule: SummaryLineRule;
        readonly line: string;
      }[];
      readonly ledgerRejected: ConstraintChangeResult["rejected"];
      readonly ledgerFull: boolean;
    };

const DATE = /\d{4}-\d{2}-\d{2}/g;
const HEX = /0x[0-9a-f]+/gi;
const LIVE =
  /(现价|当前价|最新价|标记价|权益|余额|可用保证金|未实现|浮盈|浮亏|持仓量|持仓数量)[^\n\d]{0,10}[-+]?\d/;
// 链接只吃 URL 合法的 ASCII 字符、不以标点收尾：紧贴的中文（「…/a的公告」）不算进链接
const REFERENCE =
  /0x[0-9a-f]{6,}|https?:\/\/[\w\-.~:/?#[\]@!$&'*+,;=%]*[\w\-~/#=%]|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi;
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const HEADING = /^##\s*(.+?)\s*(?:[（(].*[)）])?\s*$/;

/** 按 `## 标题` 切段；标题后的括号注释忽略。 */
function sectionsOf(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const heading = HEADING.exec(line);
    if (heading?.[1] !== undefined) {
      current = [];
      out.set(heading[1], current);
    } else if (line !== "" && current !== null) {
      current.push(line);
    }
  }
  return out;
}

const numbersOf = (text: string) =>
  new Set([...text.matchAll(NUMBER)].map((m) => m[0].replace(/,/g, "")));

/** 交易记录行的方括号槽里 ≥5 位的数字（`[日期 · coin · oid]`）。 */
function bracketOids(line: string): string[] {
  const slot = /\[([^\]]*)\]/.exec(line.replace(DATE, ""))?.[1] ?? "";
  return [...slot.matchAll(/\d{5,}/g)].map((m) => m[0]);
}

function hasToken(line: string, token: string): boolean {
  return new RegExp(`(?<!\\d)${token}(?!\\d)`).test(line);
}

function lineRule(
  section: SummaryBodySection,
  line: string,
  trustedNumbers: ReadonlySet<string>,
  oids: ReadonlySet<string>,
): SummaryLineRule | null {
  if (!/\d{4}-\d{2}-\d{2}/.test(line)) return "no_date";
  const body = line.replace(DATE, "").replace(HEX, "");
  if (LIVE.test(body)) return "live_word";
  // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
  if (section === "交易记录" && ![...oids].some((oid) => hasToken(line, oid)))
    return "trade_no_oid";
  for (const match of body.matchAll(NUMBER)) {
    const n = match[0].replace(/,/g, "");
    if (n.replace(".", "").length >= 3 && !trustedNumbers.has(n)) return "number_unsourced";
  }
  return null;
}

const dateOf = (line: string) => /\d{4}-\d{2}-\d{2}/.exec(line)?.[0] ?? "";

/**
 * 校验模型的摘要输出并应用约束变更。`previousBody` = 上一版摘要正文（已校验过，算来源）；`input` = 本段的序列化结果。
 */
export function finalizeSummary(args: {
  readonly raw: string;
  readonly finishReason: string;
  readonly input: SummaryInput;
  readonly ledger: ConstraintLedger;
  readonly previousBody: string | null;
}): SummaryFinalizeResult {
  const { raw, finishReason, input, ledger } = args;
  const previousBody = args.previousBody ?? "";
  const reasons: { code: SummaryInvalidCode; detail: string }[] = [];
  if (finishReason !== "stop") reasons.push({ code: "truncated", detail: finishReason });
  if (containsUntrustedContent(raw)) reasons.push({ code: "untrusted_marker", detail: "" });
  const sections = sectionsOf(raw);
  for (const name of [SUMMARY_CHANGES_SECTION, ...SUMMARY_BODY_SECTIONS]) {
    if (!sections.has(name)) reasons.push({ code: "missing_section", detail: name });
  }
  const ledgerText = renderConstraintLedger(ledger);
  const referenceSource = `${input.text}\n${previousBody}\n${ledgerText}`.toLowerCase();
  for (const match of raw.matchAll(REFERENCE)) {
    if (!referenceSource.includes(match[0].toLowerCase())) {
      reasons.push({ code: "unknown_reference", detail: match[0] });
    }
  }
  if (reasons.length > 0) return { status: "invalid", reasons };

  const trustedNumbers = numbersOf(
    [
      ...input.userMessages.map((m) => m.text),
      ...input.writeRecords.map((w) => w.text),
      previousBody,
      ledgerText,
    ].join("\n"),
  );
  const oids = new Set(input.writeRecords.flatMap((w) => w.oids));
  // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
  for (const line of sectionsOf(previousBody).get("交易记录") ?? []) {
    for (const oid of bracketOids(line)) oids.add(oid);
  }

  const stripped: { section: SummaryBodySection; rule: SummaryLineRule; line: string }[] = [];
  const blocks: string[] = [];
  for (const section of SUMMARY_BODY_SECTIONS) {
    const kept: string[] = [];
    for (const line of sections.get(section) ?? []) {
      if (NONE_LINE.test(line)) continue;
      const rule = lineRule(section, line, trustedNumbers, oids);
      if (rule === null) kept.push(line);
      else stripped.push({ section, rule, line });
    }
    // 模型有时新到旧排：按日期升序（同日保持原序），超上限从最旧的删
    const sorted = kept
      .map((line, index) => ({ line, index }))
      .sort((a, b) => dateOf(a.line).localeCompare(dateOf(b.line)) || a.index - b.index)
      .map((x) => x.line);
    const cap = SUMMARY_SECTION_CAPS[section];
    const overflow = Math.max(0, sorted.length - cap);
    for (const line of sorted.slice(0, overflow))
      stripped.push({ section, rule: "over_cap", line });
    const final = sorted.slice(overflow);
    // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
    blocks.push(`## ${section}\n${final.length > 0 ? final.join("\n") : "无"}`);
  }

  const changes = applyConstraintChanges(
    ledger,
    sections.get(SUMMARY_CHANGES_SECTION) ?? [],
    input.userMessages,
  );
  return {
    status: "accepted",
    body: blocks.join("\n\n"),
    ledger: changes.ledger,
    stripped,
    ledgerRejected: changes.rejected,
    ledgerFull: changes.full,
  };
}
