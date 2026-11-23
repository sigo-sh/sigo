import { z } from "zod";

import {
  approvalKindOf,
  attachmentContractViolations,
  CONNECTOR_ATTACHMENTS_FIELD,
  effectLabel,
  isConnectorManifest,
  type FactsExtension,
  type ToolAssertionSubject,
  type ToolFacts,
} from "@sigla/agent-tooling";

// connectors 持有的事实扩展（ADR-0327 §3「能力特有事实进 `facts.ext`，由持有方 zod schema 装配期校验」）：对外写（`external_write`）的 `ext` 键与
// 装配期断言原住 bot 的 `botToolFacts`，随 connectors 搬来（SIG-143）。注册表只校验键与形状、跑这里的跨字段断言，不读含义；读含义走本文件的访问器。

/** 对外写的两类（ADR-0290 §2）：`own` 自有写（存草稿、写自己的 Notion）· `send` 发出（发邮件、发帖，永远逐次确认）。 */
export const ExternalWriteClassSchema = z.enum(["own", "send"]);
export type ExternalWriteClass = z.infer<typeof ExternalWriteClassSchema>;

/**
 * 自有写在污染 Run 里能不能自动（ADR-0292 §6）：`additive` = 只新建 / 追加、不改已有对象（新建无参会人日程、存草稿、往页尾追加）；
 * `never` = 覆盖、删除、归档、移动、改名、标已读等。自有写必填，发出与其余影响不得声明；自加 MCP 的 tool 恒 `never`。
 */
export const TaintedAutoSchema = z.enum(["additive", "never"]);
export type TaintedAuto = z.infer<typeof TaintedAutoSchema>;

/**
 * 对外写（`external_write`，ADR-0288 §3 / ADR-0290）的 `ext` 键：
 * - `externalWriteClass`：对外写必填，其余影响不得声明；
 * - `editableFields`：确认卡上所有者可以改的入参字段（ADR-0290 §6，须是入参 schema 的顶层键）；
 * - `taintedAuto`：仅自有写且必填（ADR-0292 §6）；
 * - `approvalTtlMs`：审批时长比缺省 24 h 更短时声明（ADR-0290 §5）。
 */
export interface ExternalWriteExt {
  readonly externalWriteClass?: ExternalWriteClass;
  readonly editableFields?: readonly string[];
  readonly taintedAuto?: TaintedAuto;
  readonly approvalTtlMs?: number;
}

const EXTERNAL_WRITE = "external_write";

function extOf(facts: ToolFacts): Readonly<Record<string, unknown>> {
  return facts.ext ?? {};
}

/** 对外写的事实；不是对外写 → null。 */
export function externalWriteFactsOf(facts: ToolFacts): ExternalWriteExt | null {
  if (approvalKindOf(facts.effect) !== EXTERNAL_WRITE) return null;
  const ext = extOf(facts);
  const writeClass = ExternalWriteClassSchema.safeParse(ext["externalWriteClass"]);
  const taintedAuto = TaintedAutoSchema.safeParse(ext["taintedAuto"]);
  const editable = z.array(z.string()).safeParse(ext["editableFields"]);
  const ttl = z.number().safeParse(ext["approvalTtlMs"]);
  return {
    ...(writeClass.success ? { externalWriteClass: writeClass.data } : {}),
    ...(taintedAuto.success ? { taintedAuto: taintedAuto.data } : {}),
    ...(editable.success ? { editableFields: editable.data } : {}),
    ...(ttl.success ? { approvalTtlMs: ttl.data } : {}),
  };
}

/** 入参 schema 是不是带这个顶层键的对象（zod 4 的 `refine` 不换类型，对象仍有 `shape`）。 */
function inputHasTopLevelKey(input: unknown, key: string): boolean {
  const shape = (input as { readonly shape?: unknown }).shape;
  return typeof shape === "object" && shape !== null && key in shape;
}

/** 对象入参的顶层键（不是对象 schema 回空）。 */
function inputKeysOf(input: z.ZodType): string[] {
  return input instanceof z.ZodObject ? Object.keys(input.shape) : [];
}

/** 对外写（ADR-0290 §2 §5 §6 / ADR-0292 §6 / ADR-0300 §5）的断言。 */
function assertExternalWrite({ registration, contract }: ToolAssertionSubject): string[] {
  const { name, facts, input } = contract;
  const ext = extOf(facts);
  const external = approvalKindOf(facts.effect) === EXTERNAL_WRITE;
  const writeClass = ext["externalWriteClass"];
  // 对外写必标类（ADR-0290 §2），其余不得有。
  if (external !== (writeClass !== undefined)) {
    return [
      external
        ? `"${name}" is external_write without an externalWriteClass`
        : `"${name}" declares externalWriteClass but is ${effectLabel(facts.effect)}`,
    ];
  }
  // 自有写必声明污染下能否自动（ADR-0292 §6，缺省不给）；`additive` 只许出现在自有写上，发出与其余影响不得声明。
  if ((writeClass === "own") !== (ext["taintedAuto"] !== undefined)) {
    return [
      writeClass === "own"
        ? `"${name}" is an own external write without taintedAuto`
        : `"${name}" declares taintedAuto but is not an own external write`,
    ];
  }
  // 卡上可编辑字段与更短的审批时长只给对外写（ADR-0290 §5 §6）；可编辑字段须是入参的顶层键。
  const editableFields = ext["editableFields"];
  const approvalTtlMs = ext["approvalTtlMs"];
  if (!external && (editableFields !== undefined || approvalTtlMs !== undefined)) {
    return [`"${name}" declares editableFields / approvalTtlMs but is not external_write`];
  }
  if (typeof approvalTtlMs === "number" && !(approvalTtlMs > 0)) {
    return [`"${name}" approvalTtlMs must be positive`];
  }
  for (const field of Array.isArray(editableFields) ? editableFields : []) {
    if (typeof field === "string" && !inputHasTopLevelKey(input, field)) {
      return [`"${name}" editable field "${field}" is not an input field`];
    }
  }
  if (!isConnectorManifest(registration)) return [];
  // 所有者自加 MCP 的 tool 污染下恒不自动（ADR-0292 §6），所有者不能改。
  if (ext["taintedAuto"] === "additive" && registration.source === "owner") {
    return [
      `"${name}" is additive but connector "${registration.id}" is owner-added (always never)`,
    ];
  }
  // 附件契约（ADR-0300 §5）：官方 connector 的写 tool 要带文件只能经 `artifactIds`（自加 MCP 的 schema 是 server 给的，不在此列）。
  if (registration.source === "catalog" && external) {
    const violations = attachmentContractViolations(inputKeysOf(input));
    if (violations.length > 0) {
      return [
        `"${name}" takes files via ${violations.join(", ")}; attachments must be "${CONNECTOR_ATTACHMENTS_FIELD}" (artifact ids)`,
      ];
    }
  }
  return [];
}

/** connectors 提供的事实扩展：组合根原样并进注册表的 `extensions`。 */
export const EXTERNAL_WRITE_FACTS_EXTENSION: FactsExtension = {
  fields: {
    externalWriteClass: ExternalWriteClassSchema,
    editableFields: z.array(z.string()),
    taintedAuto: TaintedAutoSchema,
    approvalTtlMs: z.number(),
  },
  assert: assertExternalWrite,
};
