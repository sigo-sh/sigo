// 约束账本（ADR-0242 §4，SIGLA-2007）：约束由代码保管，模型只报告「新增 / 修订 / 撤销 + 用户原话」。
//
// - 原话（去空白后）必须是本段某条用户消息的子串才写入，日期取那条消息的日期；分句开头的连接词（还有 / 另外 / 那 …）可省；
// - 新增 / 修订的原话得像一条规矩，撤销的原话不能是问句（`constraintQuote.ts`，SIGLA-2078）；
// - 修订不删旧条，新增一条记 `revises`；修订 / 撤销的编号不存在即拒该条；撤销一条修订版按修订记（改回从前）；
// - 撤销的原话要和目标那条（含修订链）有共同内容词，对不上拒；连带删的修订也要和被撤的内容沾边，挂错话题的留下并脱链；
// - 同一批里同一句原话既报新增又报（合格的）修订：以修订为准；
// - 编号只增不复用（`nextId`），撤销过的编号不会指向新约束；
// - 上限 2K token：写满不淘汰，新增 / 修订一律拒并报告 `full`，撤销照常。
// 账本存进压缩记录，不是新的记忆实体。
import { estimateTokens } from "@sigla/agent-tooling";

import {
  isQuestion,
  looksLikeRule,
  matchQuote,
  onlyLoosens,
  sharesContent,
  squash,
} from "./constraintQuote";
import type { SummaryUserMessage } from "./summaryInput";

export const CONSTRAINT_LEDGER_TOKEN_LIMIT = 2_000;

export interface ConstraintEntry {
  /** 渲染成 `C<id>`。 */
  readonly id: number;
  /** 用户说这句话那天（UTC，YYYY-MM-DD）。 */
  readonly date: string;
  /** 用户原话，逐字。 */
  readonly quote: string;
  /** 修订了哪一条；新增为 null。 */
  readonly revises: number | null;
}

export interface ConstraintLedger {
  readonly entries: readonly ConstraintEntry[];
  /** 下一条的编号，只增。 */
  readonly nextId: number;
}

export const EMPTY_CONSTRAINT_LEDGER: ConstraintLedger = { entries: [], nextId: 1 };

export type ConstraintChangeRejection =
  /** 原话不在本段用户消息里（防洗白、防谎报）。 */
  | "quote_not_in_segment"
  /** 原话只是某条用户消息的半截（没从分句边界起止），截掉「不要」之类会反转意思。 */
  | "quote_partial"
  /** 原话不像一条规矩：问句，或不带任何规矩用语的陈述（闲聊、报事实）。 */
  | "not_constraint"
  /** 撤销的原话和那条约束（含其修订链）没有共同的内容词：编号指错了，宁可漏撤也不误撤。 */
  | "revoke_mismatch"
  /**
   * 同一条用户消息里撤销了某条，又把那句的后半（「…取消吧，现在也可以做 meme 了」）报成新增 / 修订：那只是撤销后的状态，
   * 不是新规矩。只挡只说放开（带「可以 / 也能」、不带收紧用语）且和被撤那条沾边的；「meme 只做 DOGE」「meme 杠杆 3x」照收。
   */
  | "revoke_restated"
  /** 同一句原话已在账本里（或同批里同一句原话也报了修订，以修订为准）。 */
  | "duplicate_quote"
  /** 修订 / 撤销的编号不存在。 */
  | "unknown_id"
  /** 账本写满，拒绝新增。 */
  | "ledger_full"
  /** 不是「新增 / 修订 C编号 / 撤销 C编号 「原话」」的格式。 */
  | "unparsable";

export interface ConstraintChangeResult {
  /** 无任何变更时与入参同一引用。 */
  readonly ledger: ConstraintLedger;
  readonly applied: readonly string[];
  readonly rejected: readonly {
    readonly line: string;
    readonly reason: ConstraintChangeRejection;
  }[];
  /** 有新增 / 修订因写满被拒（调用方告警）。 */
  readonly full: boolean;
}

function entryLine(entry: ConstraintEntry): string {
  // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
  const revises = entry.revises === null ? "" : ` · 修订 C${String(entry.revises)}`;
  return `- [C${String(entry.id)} · ${entry.date}${revises}] 「${entry.quote}」`;
}

/** 给模型看的账本（摘要请求的 `<当前约束>`、主调用前置的「用户约束」段）。 */
export function renderConstraintLedger(ledger: ConstraintLedger): string {
  return ledger.entries.map(entryLine).join("\n");
}

export const NONE_LINE = /^[-*]?\s*[（(]?无[)）]?。?$/;
/** 编号可写多个（`C1/C8`）：只有修订接受，挂到其中最新那条上。 */
const CHANGE = /^[-*]?\s*(新增|修订|撤销)\s*(?:C(\d+(?:\s*[/、,，]\s*C?\d+)*))?\s*「(.+)」\s*$/;

const OPS = { 新增: "add", 修订: "revise", 撤销: "revoke" } as const;

type ParsedChange =
  | { readonly op: "add"; readonly quote: string }
  | { readonly op: "revise" | "revoke"; readonly ids: readonly number[]; readonly quote: string };

function parseChange(line: string): ParsedChange | null {
  const match = CHANGE.exec(line);
  const word = match?.[1] as keyof typeof OPS | undefined;
  const quote = match?.[3]?.trim();
  if (match === null || word === undefined || quote === undefined || quote === "") return null;
  const op = OPS[word];
  if (op === "add") return { op, quote };
  if (match[2] === undefined) return null;
  const ids = (match[2].match(/\d+/g) ?? []).map(Number);
  // 撤销只撤指定的那一条：一行写多个编号视为看不懂，宁可漏撤也不连带误撤
  if (op === "revoke" && ids.length !== 1) return null;
  return { op, ids, quote };
}

/** 过了核对的一行：原话出处、修订 / 撤销的目标编号都已落定。 */
type CheckedChange =
  | { readonly op: "add"; readonly quote: string; readonly date: string }
  | {
      readonly op: "revise" | "revoke";
      readonly quote: string;
      readonly date: string;
      /** 原话出自的那条用户消息（按对象认，同文的两条消息不混）。 */
      readonly source: Source;
      readonly target: number;
    };

interface Source {
  readonly date: string;
  readonly text: string;
}

/** 从 `roots` 往下收修订它们的条目（传递），`accept` 决定收不收；返回收进来的全部编号（含 roots）。 */
function collectRevisions(
  entries: readonly ConstraintEntry[],
  roots: Iterable<number>,
  accept: (entry: ConstraintEntry, collected: ReadonlySet<number>) => boolean,
): Set<number> {
  const ids = new Set(roots);
  for (let grew = true; grew;) {
    grew = false;
    for (const entry of entries) {
      if (entry.revises === null || !ids.has(entry.revises) || ids.has(entry.id)) continue;
      if (!accept(entry, ids)) continue;
      ids.add(entry.id);
      grew = true;
    }
  }
  return ids;
}

/** 一条约束所在的整棵修订树：往上到根，再从根往下全部（含兄弟修订）。 */
function revisionTree(entries: readonly ConstraintEntry[], id: number): ConstraintEntry[] {
  let root = id;
  for (
    let at = entries.find((entry) => entry.id === id);
    at !== undefined && at.revises !== null;
    at = entries.find((entry) => entry.id === root)
  ) {
    root = at.revises;
  }
  const ids = collectRevisions(entries, [root], () => true);
  return entries.filter((entry) => ids.has(entry.id));
}

/**
 * 撤销一条连带撤掉修订它的条目（传递）：「彻底不要了」不能让修订版继续生效。只连带和已撤内容（或撤销原话）沾边的修订：
 * 模型偶尔把另一个话题的新规矩报成「修订」挂错链（白名单挂到 meme 下），那条留下并脱链，不随着被误删。
 */
function withoutRevoked(
  entries: readonly ConstraintEntry[],
  id: number,
  revokeQuote: string,
): ConstraintEntry[] {
  const quoteOf = new Map(entries.map((entry) => [entry.id, entry.quote]));
  const gone = collectRevisions(entries, [id], (entry, collected) =>
    sharesContent(entry.quote, [revokeQuote, ...[...collected].map((at) => quoteOf.get(at) ?? "")]),
  );
  return entries
    .filter((entry) => !gone.has(entry.id))
    .map((entry) =>
      entry.revises !== null && gone.has(entry.revises) ? { ...entry, revises: null } : entry,
    );
}

/** 原话整句出自的第一条用户消息，及被省掉的开头连接词。 */
function wholeSource(
  sources: readonly Source[],
  quote: string,
): { readonly source: Source; readonly lead: string } | undefined {
  for (const source of sources) {
    const match = matchQuote(source.text, quote);
    if (match.kind === "whole") return { source, lead: match.lead };
  }
  return undefined;
}

/** 一行变更的核对（不看账本写满、不看重复）：原话出处 → 像不像规矩 → 编号 → 撤销指认。 */
function checkChange(
  change: ParsedChange,
  sources: readonly Source[],
  entries: readonly ConstraintEntry[],
): CheckedChange | ConstraintChangeRejection {
  const found = wholeSource(sources, squash(change.quote));
  if (found === undefined) {
    const quote = squash(change.quote);
    return sources.some((source) => matchQuote(source.text, quote).kind === "partial")
      ? "quote_partial"
      : "quote_not_in_segment";
  }
  const { source, lead } = found;
  // 撤销的原话是「那条取消吧」「meme 那个算了」，不带规矩用语，只挡问句；新增 / 修订补回省掉的连接词再看（「以后」也是规矩用语）
  const shaped =
    change.op === "revoke" ? !isQuestion(change.quote) : looksLikeRule(`${lead}${change.quote}`);
  if (!shaped) return "not_constraint";
  if (change.op === "add") {
    return { op: "add", quote: change.quote, date: source.date };
  }
  // 修订写了多个编号时挂到其中最新（编号最大）的那条上
  const known = change.ids.filter((id) => entries.some((entry) => entry.id === id));
  if (known.length === 0) return "unknown_id";
  const target = Math.max(...known);
  if (
    change.op === "revoke" &&
    !sharesContent(
      change.quote,
      revisionTree(entries, target).map((entry) => entry.quote),
    )
  ) {
    return "revoke_mismatch";
  }
  return { op: change.op, quote: change.quote, date: source.date, source, target };
}

const fits = (entries: readonly ConstraintEntry[], nextId: number) =>
  estimateTokens(renderConstraintLedger({ entries, nextId })) <= CONSTRAINT_LEDGER_TOKEN_LIMIT;

/** 把模型报的「约束变更」段逐行应用到账本。 */
export function applyConstraintChanges(
  ledger: ConstraintLedger,
  changeLines: readonly string[],
  userMessages: readonly SummaryUserMessage[],
): ConstraintChangeResult {
  const sources = userMessages.map((message) => ({
    date: message.date,
    text: squash(message.text),
  }));
  const lines = changeLines
    .map((raw) => raw.trim())
    .filter((line) => line !== "" && !NONE_LINE.test(line));
  // 模型有时对同一句原话既报「新增」又报「修订」：以（过了核对的）修订为准，否则独立的新增条以后被撤销会整条删掉、丢了修订关系
  const revisedQuotes = new Set(
    lines.flatMap((line) => {
      const change = parseChange(line);
      if (change?.op !== "revise") return [];
      return typeof checkChange(change, sources, ledger.entries) === "string"
        ? []
        : [squash(change.quote)];
    }),
  );

  // 本批（过了核对的）撤销：出自哪条用户消息、被撤那条的整棵修订树原话。对着进批前的账本算，行序不影响
  const revokes = lines.flatMap((line) => {
    const change = parseChange(line);
    if (change?.op !== "revoke") return [];
    const checked = checkChange(change, sources, ledger.entries);
    if (typeof checked === "string" || checked.op === "add") return [];
    const tree = revisionTree(ledger.entries, checked.target).map((entry) => entry.quote);
    return [{ source: checked.source, said: [change.quote, ...tree] }];
  });
  const restatesRevoke = (change: ParsedChange): boolean => {
    if (change.op === "revoke" || !onlyLoosens(change.quote)) return false;
    const source = wholeSource(sources, squash(change.quote))?.source;
    return revokes.some(
      (revoke) => revoke.source === source && sharesContent(change.quote, revoke.said),
    );
  };

  let entries = [...ledger.entries];
  let nextId = ledger.nextId;
  let full = false;
  const applied: string[] = [];
  const rejected: { line: string; reason: ConstraintChangeRejection }[] = [];

  for (const line of lines) {
    const parsed = parseChange(line);
    const change =
      parsed === null
        ? "unparsable"
        : restatesRevoke(parsed)
          ? "revoke_restated"
          : checkChange(parsed, sources, entries);
    if (typeof change === "string") {
      rejected.push({ line, reason: change });
      continue;
    }
    const quote = squash(change.quote);
    const duplicate = entries.some((entry) => squash(entry.quote) === quote);
    const target = change.op === "add" ? null : change.target;
    const entry = { id: nextId, date: change.date, quote: change.quote, revises: target };
    if (change.op === "revoke") {
      // 撤销规矩本身才删；撤销一条修订版 = 把这条规矩改回从前，按修订记（修订不删旧条，以较新的为准）。
      // 那句记不下（写满 / 同句已在）时撤销照常：直接删掉那条修订版
      const revokesRevision = entries.some((e) => e.id === target && e.revises !== null);
      if (revokesRevision && !duplicate && fits([...entries, entry], nextId)) {
        entries = [...entries, entry];
        nextId += 1;
      } else {
        entries = withoutRevoked(entries, change.target, change.quote);
      }
      applied.push(line);
      continue;
    }
    if (duplicate || (change.op === "add" && revisedQuotes.has(quote))) {
      rejected.push({ line, reason: "duplicate_quote" });
      continue;
    }
    if (!fits([...entries, entry], nextId)) {
      full = true;
      rejected.push({ line, reason: "ledger_full" });
      continue;
    }
    entries = [...entries, entry];
    nextId += 1;
    applied.push(line);
  }

  const changed = applied.length > 0;
  return { ledger: changed ? { entries, nextId } : ledger, applied, rejected, full };
}
