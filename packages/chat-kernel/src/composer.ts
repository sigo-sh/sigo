// 输入框的「纯文本 + entities」区间维护（ADR-0365 §6 / §9）：两壳共用，React-free。
// 结论来自 RN 原型（分支 `prototype/rn-composer-entities` 的 FINDINGS）：
//  * 原生 TextInput / textarea 只给「新全文」，编辑区间靠 diff；`caretHint`（编辑前光标）在重复字符时封顶公共前缀；
//  * 光标正好在实体尾退格 = 整块删掉实体（atomic backspace），其余碰到实体内部的编辑一律 degrade（实体消失、文字留着）；
//  * 插入候选后实体文本后面补一个空格，光标落在空格之后；
//  * 偏移按 UTF-16 code unit（= JS 字符串下标），左闭右开，与 `Entity` / wire 同口径。
// 壳层的三件事（一次性推 selection、丢弃过期 sel、IME 组字期间不回写）不在这里：
// 这里只保证「不产生回写」的编辑（degrade）不要求壳碰原生文本，只有整块删除才返回 `rewritten` + 一次性 selection。
import { validEntitiesOf, type Entity, type MentionTarget } from "./entity";

export interface ComposerDoc {
  readonly text: string;
  readonly entities: readonly Entity[];
}

export interface ComposerSelection {
  readonly start: number;
  readonly end: number;
}

export const EMPTY_COMPOSER_DOC: ComposerDoc = { text: "", entities: [] };

/** 一次编辑 = 把 [start, start + removed) 换成 inserted。 */
export interface ComposerTextEdit {
  readonly start: number;
  readonly removed: number;
  readonly inserted: string;
}

/** 实体尾按退格 / 组字提交后的结果。`rewritten` = 文本被我们改写，壳必须回写 value 并推一次 selection。 */
export interface ComposerChange {
  readonly doc: ComposerDoc;
  readonly selection: ComposerSelection | null;
  readonly rewritten: boolean;
}

/**
 * 光标提示按当前文本长度截断：回写后会来一条仍然指向旧文本的过期 `sel`，拿它当下一次 diff 的提示会偏。
 * 壳在调用 `composerApplyText` 前过一遍。
 */
export function clampComposerCaret(hint: number | undefined, length: number): number | undefined {
  if (hint === undefined || !Number.isFinite(hint)) return undefined;
  const floored = Math.max(0, Math.floor(hint));
  return Math.min(floored, length);
}

/**
 * 由前后文本推出编辑区间。`caretHint` = 编辑前的光标起点：重复字符（"aa"→"aaa"）时公共前缀会越过真实插入点，
 * 用它封顶。提示不可靠时仍能得到「文本等价」的编辑，只是位置可能偏到同字符串里。
 */
export function composerDiff(prev: string, next: string, caretHint?: number): ComposerTextEdit {
  const max = Math.min(prev.length, next.length);
  let prefix = 0;
  while (prefix < max && prev.charCodeAt(prefix) === next.charCodeAt(prefix)) prefix++;
  const hint = clampComposerCaret(caretHint, prev.length);
  if (hint !== undefined && hint < prefix) prefix = hint;
  let suffix = 0;
  while (
    suffix < max - prefix &&
    prev.charCodeAt(prev.length - 1 - suffix) === next.charCodeAt(next.length - 1 - suffix)
  )
    suffix++;
  return {
    start: prefix,
    removed: prev.length - prefix - suffix,
    inserted: next.slice(prefix, next.length - suffix),
  };
}

const endOf = (entity: Entity): number => entity.end;

/**
 * 把原生输入框产生的新全文并进 doc。规则（FINDINGS §3）：
 *  * 编辑完全在实体前 → 实体平移；完全在实体后（含正好在实体头 / 尾插入）→ 不动；
 *  * 「退格删在实体尾」→ 整块删除实体并推一次光标（`rewritten`）；
 *  * 其它碰到实体内部的编辑 → degrade：丢掉实体，文字按原生输入留下（不读回写，IME 组字不会被打断）。
 * 已被删掉 / 降级的实体不参与后续平移。
 */
export function composerApplyText(
  doc: ComposerDoc,
  nextText: string,
  caretHint?: number,
): ComposerChange {
  if (nextText === doc.text) return { doc, selection: null, rewritten: false };
  const edit = composerDiff(doc.text, nextText, caretHint);
  const editEnd = edit.start + edit.removed;

  // atomic backspace：纯删除，删除区间的末尾正好是某个实体的末尾，且删除没越过实体开头。
  if (edit.inserted === "" && edit.removed > 0) {
    const hit = doc.entities.find(
      (entity) => editEnd === endOf(entity) && edit.start >= entity.start,
    );
    if (hit !== undefined) {
      const text = doc.text.slice(0, hit.start) + doc.text.slice(hit.end);
      const entities = doc.entities
        .filter((entity) => entity !== hit)
        .map((entity) =>
          entity.start >= hit.end
            ? {
                ...entity,
                start: entity.start - hit.end + hit.start,
                end: entity.end - hit.end + hit.start,
              }
            : entity,
        );
      return {
        doc: { text, entities },
        selection: { start: hit.start, end: hit.start },
        rewritten: true,
      };
    }
  }

  const delta = edit.inserted.length - edit.removed;
  const entities: Entity[] = [];
  for (const entity of doc.entities) {
    if (editEnd <= entity.start) {
      entities.push({ ...entity, start: entity.start + delta, end: entity.end + delta });
    } else if (edit.start >= endOf(entity)) {
      entities.push(entity);
    }
    // degrade：编辑碰到了实体内部 → 实体消失，文字留着。
  }
  return { doc: { text: nextText, entities }, selection: null, rewritten: false };
}

/** 触发符：`@` 提及、`$` 币种、`/` 技能。 */
export type ComposerTriggerChar = "@" | "$" | "/";

export interface ComposerTrigger {
  readonly char: ComposerTriggerChar;
  /** 触发符在下标。 */
  readonly start: number;
  /** 触发符之后到光标之间的查询串（不含空白）。 */
  readonly query: string;
}

/**
 * 光标前最近的 `@` / `$` / `/`：触发符在行首或空白之后，中间没有空白，且不在已有实体里。
 * 光标不折叠（选中一段）→ null；`@` / `$` 允许空查询（一打出来就出候选），`/` 同样。
 */
export function composerTriggerAt(
  doc: ComposerDoc,
  caret: ComposerSelection | number,
): ComposerTrigger | null {
  const start = typeof caret === "number" ? caret : caret.start;
  const end = typeof caret === "number" ? caret : caret.end;
  if (start !== end) return null;
  if (start < 0 || start > doc.text.length) return null;
  for (let index = start - 1; index >= 0; index--) {
    const character = doc.text[index] as string;
    if (/\s/.test(character)) return null;
    if (character === "@" || character === "$" || character === "/") {
      const before = index === 0 ? " " : (doc.text[index - 1] as string);
      if (!/\s/.test(before)) return null;
      // `//` / `@@` / `$$` 这类连写不触发（第二个字符不是合法查询）。
      const query = doc.text.slice(index + 1, start);
      if (query.includes(character)) return null;
      if (doc.entities.some((entity) => index >= entity.start && index < entity.end)) return null;
      return { char: character, start: index, query };
    }
  }
  return null;
}

/** 选中一个候选：把 `@查询` / `$查询` / `/查询` 换成候选文本 + 一个空格，返回新 doc 与新光标（空格之后）。 */
export interface ComposerEntityCandidate {
  readonly kind: Entity["kind"];
  /** 插进正文的显示文本，如 `@Alice` / `$BTC` / `/summarize`。 */
  readonly text: string;
  /** mention 的 userId / botId、cashtag 的 symbol、skill 的 skillId；link 不用这个入口。 */
  readonly ref: string;
  /** mention 的对象类型；缺省 `user`。 */
  readonly mentionKind?: MentionTarget["kind"];
  /** skill 钉住的版本（bot 发送需要，不进消息 wire）。 */
  readonly skillVersion?: number;
}

function candidateEntity(
  trigger: ComposerTrigger,
  candidate: ComposerEntityCandidate,
  start: number,
): Entity | null {
  const end = start + candidate.text.length;
  switch (candidate.kind) {
    case "mention": {
      if (trigger.char !== "@") return null;
      const kind = candidate.mentionKind ?? "user";
      const target: MentionTarget = kind === "all" ? { kind: "all" } : { kind, id: candidate.ref };
      return { kind: "mention", start, end, target };
    }
    case "cashtag":
      return trigger.char === "$" ? { kind: "cashtag", start, end, symbol: candidate.ref } : null;
    case "skill":
      return trigger.char === "/"
        ? {
            kind: "skill",
            start,
            end,
            skillId: candidate.ref,
            ...(candidate.skillVersion === undefined ? {} : { version: candidate.skillVersion }),
          }
        : null;
    case "link":
      return null;
  }
}

export function composerInsertEntity(
  doc: ComposerDoc,
  trigger: ComposerTrigger,
  caret: number,
  candidate: ComposerEntityCandidate,
): { readonly doc: ComposerDoc; readonly selection: ComposerSelection } {
  const entity = candidateEntity(trigger, candidate, trigger.start);
  if (entity === null) throw new Error("candidate does not match trigger");
  const replaced = caret - trigger.start;
  const inserted = `${candidate.text} `;
  const text = doc.text.slice(0, trigger.start) + inserted + doc.text.slice(caret);
  const delta = inserted.length - replaced;
  const entities = [
    ...doc.entities.map((existing) =>
      existing.start >= caret
        ? { ...existing, start: existing.start + delta, end: existing.end + delta }
        : existing,
    ),
    entity,
  ].sort((a, b) => a.start - b.start);
  const position = trigger.start + inserted.length;
  return { doc: { text, entities }, selection: { start: position, end: position } };
}

/** 渲染用：把文本切成普通段 / 实体段（非法 / 越界 / 重叠的实体被丢掉，那一段退回普通文字）。 */
export interface ComposerSegment {
  readonly text: string;
  readonly entity: Entity | null;
}

export function composerSegments(doc: ComposerDoc): ComposerSegment[] {
  const segments: ComposerSegment[] = [];
  let cursor = 0;
  for (const entity of validEntitiesOf(doc.text, doc.entities)) {
    if (entity.start > cursor)
      segments.push({ text: doc.text.slice(cursor, entity.start), entity: null });
    segments.push({ text: doc.text.slice(entity.start, entity.end), entity });
    cursor = entity.end;
  }
  if (cursor < doc.text.length) segments.push({ text: doc.text.slice(cursor), entity: null });
  return segments;
}

/** 发送时要带的 entity（只留合法区间，丢掉越界 / 重叠的）。 */
export function composerEntitiesOf(doc: ComposerDoc): Entity[] {
  return validEntitiesOf(doc.text, doc.entities);
}

/**
 * 发送前去掉首尾空白：发送路径会 `trim`（服务端也 trim），如果不一起平移，entity 区间就会整体偏掉。
 * 完全落在被裁掉的空白里 / 越过新正文的实体直接丢掉。
 */
export function trimComposerDoc(doc: ComposerDoc): ComposerDoc {
  const text = doc.text.trim();
  if (text === doc.text) return { text, entities: composerEntitiesOf(doc) };
  const leading = doc.text.length - doc.text.trimStart().length;
  const entities = doc.entities.flatMap((entity) => {
    const start = entity.start - leading;
    const end = entity.end - leading;
    if (start < 0 || end > text.length) return [];
    return [{ ...entity, start, end }];
  });
  return { text, entities: validEntitiesOf(text, entities) };
}
