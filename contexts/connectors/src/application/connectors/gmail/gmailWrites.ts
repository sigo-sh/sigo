import { ConnectorToolError } from "@sigla/agent-tooling";
import { isRecord } from "@sigla/shared-kernel/server";

import type {
  ExternalWriteFailure,
  GmailDraftCardWire,
  GmailDraftSnapshot,
  GmailSendCardWire,
} from "../../../domain/connectors/externalWrite";
import {
  CreateDraftInputSchema,
  GMAIL_BODY_MAX,
  GMAIL_SEND_EDITABLE_FIELDS,
  GMAIL_TOOL_NAMES,
  isGmailWriteTool,
  SendDraftInputSchema,
  type GmailWriteToolName,
} from "../../../domain/connectors/gmail/gmailTools";
import {
  createDraft,
  getDraft,
  rawMessageOf,
  sendDraft,
  updateDraft,
  type DraftContent,
  type GmailApi,
  type GmailWriteResponse,
} from "../../../infrastructure/connectors/gmail/gmailApi";
import type {
  ExternalWriteAdapter,
  ParsedWriteArgs,
  WriteAttemptOutcome,
  WriteContext,
} from "../externalWriteAdapters";

// `gmail__*` 对外写（SIGLA-2402，ADR-0291 §3.6）：
// - 存草稿 = 自有写（草稿只在所有者自己的邮箱里，追加型），纯文本。
// - 发草稿 = 发出，恒逐次确认（ADR-0290 §4：发出不能自动）。建卡时向 Gmail 读草稿，卡上给所有者看发件账号、收件人 / 抄送 / 密送、主题、
//   正文全文、附件名；`contentHash` 钉住那一刻的草稿。批准时重读草稿，被改过 → 不发（所有者看到的必须就是发出去的）。
//   没附件的草稿：先用「卡上看到的内容（含所有者在卡上的修改）」重写草稿再发，保证发出的正好是卡上那份纯文本；带附件的草稿不能在卡上改
//  （重写会丢附件），按原样发。

export interface GmailWriteDeps {
  /** 这个连接的已认证 Gmail 句柄；本环境没配 → null。 */
  readonly api: (context: WriteContext) => Promise<GmailApi | null>;
}

const SCHEMAS = {
  [GMAIL_TOOL_NAMES.createDraft]: CreateDraftInputSchema,
  [GMAIL_TOOL_NAMES.sendDraft]: SendDraftInputSchema,
} as const;

/** 发出卡上的覆盖字段（所有者在卡上改的；模型按说明只给 draftId）。 */
const OVERRIDE_FIELDS = GMAIL_SEND_EDITABLE_FIELDS;

function tool(name: string): GmailWriteToolName {
  if (!isGmailWriteTool(name)) throw new Error(`"${name}" is not a gmail write`);
  return name;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function hasOverrides(args: Readonly<Record<string, unknown>>): boolean {
  return OVERRIDE_FIELDS.some((field) => args[field] !== undefined);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** 草稿内容的指纹（建卡与批准时各算一次，不一致 = 草稿在 Gmail 里被改过）。 */
export function draftContentHash(draft: DraftContent): Promise<string> {
  return sha256Hex(
    JSON.stringify([
      draft.threadId,
      draft.to,
      draft.cc,
      draft.bcc,
      draft.subject,
      draft.body,
      draft.attachments,
      draft.inReplyTo ?? null,
      draft.references ?? null,
    ]),
  );
}

/** 草稿 ⊕ 覆盖值 = 卡上显示、批准后发出的内容。 */
function effectiveOf(
  draft: DraftContent,
  args: Readonly<Record<string, unknown>>,
): GmailDraftSnapshot {
  return {
    to: args["to"] === undefined ? draft.to : strings(args["to"]),
    cc: args["cc"] === undefined ? draft.cc : strings(args["cc"]),
    bcc: args["bcc"] === undefined ? draft.bcc : strings(args["bcc"]),
    subject: typeof args["subject"] === "string" ? args["subject"] : draft.subject,
    body: typeof args["body"] === "string" ? args["body"] : draft.body,
    attachments: draft.attachments,
  };
}

class GmailPreconditionError extends ConnectorToolError<string> {}

/** 能不能把这份草稿交给所有者确认后发出：有收件人、正文不超卡能显示的长度；带附件的不接受卡上修改。 */
function checkSendable(
  draft: DraftContent,
  effective: GmailDraftSnapshot,
  args: Readonly<Record<string, unknown>>,
) {
  if (effective.to.length + effective.cc.length + effective.bcc.length === 0) {
    throw new GmailPreconditionError("invalid_input", "that draft has no recipients");
  }
  if (effective.body.length > GMAIL_BODY_MAX) {
    throw new GmailPreconditionError(
      "invalid_input",
      `that draft is longer than ${String(GMAIL_BODY_MAX)} characters, too long to review on a card; ask the owner to send it from Gmail`,
    );
  }
  if (draft.attachments.length > 0 && hasOverrides(args)) {
    throw new GmailPreconditionError(
      "invalid_input",
      "a draft with attachments cannot be changed before sending; ask the owner to edit it in Gmail",
    );
  }
}

async function readDraft(api: GmailApi, draftId: string): Promise<DraftContent> {
  try {
    return await getDraft(api, draftId);
  } catch (error) {
    if (error instanceof ConnectorToolError && error.code === "invalid_input") {
      throw new GmailPreconditionError(
        "invalid_input",
        "that draft no longer exists (it may have been sent or deleted)",
      );
    }
    throw error;
  }
}

function parseArgs(name: string, input: unknown): ParsedWriteArgs {
  const parsed = SCHEMAS[tool(name)].safeParse(input);
  if (parsed.success) return { ok: true, args: parsed.data };
  const issue = parsed.error.issues[0];
  return {
    ok: false,
    message:
      issue === undefined
        ? "invalid input"
        : `${issue.path.join(".") || "input"}: ${issue.message}`,
  };
}

export function gmailWriteAdapter(deps: GmailWriteDeps): ExternalWriteAdapter {
  const apiOf = async (context: WriteContext) => {
    const api = await deps.api(context);
    if (api === null) {
      throw new ConnectorToolError(
        "connector_unavailable",
        `${context.manifest.title} is not available right now`,
      );
    }
    return api;
  };
  return {
    handles: isGmailWriteTool,
    parseArgs,
    // 草稿只在所有者自己的邮箱里（别人看不到）；发草稿是发出，闸第 4 条不看这一位。
    ownSpace: () => true,
    payloadTexts: (_name, args) =>
      ["subject", "body"].flatMap((key) => {
        const value = args[key];
        return typeof value === "string" && value !== "" ? [value] : [];
      }),
    recipients: (_name, args) => [
      ...strings(args["to"]),
      ...strings(args["cc"]),
      ...strings(args["bcc"]),
    ],
    prepareCard: async (name, args, common, context) => {
      if (tool(name) === GMAIL_TOOL_NAMES.createDraft) {
        const card: GmailDraftCardWire = {
          kind: "gmail.draft",
          connection: common.connection,
          send: false,
          editableFields: common.editableFields,
          offerAutoOwn: common.offerAutoOwn,
        };
        return card;
      }
      const draft = await readDraft(await apiOf(context), String(args["draftId"]));
      const effective = effectiveOf(draft, args);
      checkSendable(draft, effective, args);
      const warnings = common.warningsFor?.(
        [...effective.to, ...effective.cc, ...effective.bcc],
        [effective.subject, effective.body],
      );
      const card: GmailSendCardWire = {
        kind: "gmail.send",
        connection: common.connection,
        send: true,
        from: context.connection.externalAccount,
        draft: effective,
        contentHash: await draftContentHash(draft),
        // 带附件的草稿重写会丢附件：卡上不给改
        editableFields: draft.attachments.length > 0 ? [] : common.editableFields,
        ...(warnings === undefined ? {} : { warnings }),
      };
      return card;
    },
    execute: async (name, args, context) => {
      let api: GmailApi;
      try {
        api = await apiOf(context);
      } catch {
        return {
          kind: "rejected",
          error: "connector_unavailable",
          message: `Nothing was sent: ${context.manifest.title} is not available right now.`,
        };
      }
      if (tool(name) === GMAIL_TOOL_NAMES.createDraft) {
        if (!context.submit()) return { kind: "unresolved" };
        return settle(
          await attempt(() =>
            createDraft(
              api,
              rawMessageOf({
                to: strings(args["to"]),
                cc: strings(args["cc"]),
                bcc: strings(args["bcc"]),
                subject: String(args["subject"]),
                body: String(args["body"]),
              }),
            ),
          ),
          "draft",
        );
      }
      return executeSend(api, args, context);
    },
    approvalAudit: async (name, edited, original, preview) => {
      if (tool(name) !== GMAIL_TOOL_NAMES.sendDraft) return {};
      const shown = snapshotOf(preview);
      if (shown === null) return {};
      // 卡上看到的是「草稿快照 ⊕ 建卡时意图里的覆盖」；批准时所有者再改的进了 `edited`
      const before = original === undefined ? shown : { ...shown, ...pickRecipients(original) };
      const after = { ...shown, ...pickRecipients(edited) };
      const recipientsEdited = (["to", "cc", "bcc"] as const).some(
        (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
      );
      const body = typeof edited["body"] === "string" ? edited["body"] : shown.body;
      return {
        ...(recipientsEdited
          ? {
              recipientsBefore: { to: before.to, cc: before.cc, bcc: before.bcc },
              recipientsAfter: { to: after.to, cc: after.cc, bcc: after.bcc },
            }
          : {}),
        bodySha256: await sha256Hex(body),
      };
    },
  };
}

function pickRecipients(args: Readonly<Record<string, unknown>>) {
  return Object.fromEntries(
    (["to", "cc", "bcc"] as const).flatMap((field) =>
      args[field] === undefined ? [] : [[field, strings(args[field])]],
    ),
  ) as Partial<Record<"to" | "cc" | "bcc", string[]>>;
}

/** 预览里的草稿快照与指纹（坏形状 = null）。 */
function snapshotOf(
  preview: unknown,
): (GmailDraftSnapshot & { readonly contentHash: string }) | null {
  if (!isRecord(preview) || preview["kind"] !== "gmail.send") return null;
  const draft = preview["draft"];
  const hash = preview["contentHash"];
  if (!isRecord(draft) || typeof hash !== "string") return null;
  return {
    to: strings(draft["to"]),
    cc: strings(draft["cc"]),
    bcc: strings(draft["bcc"]),
    subject: typeof draft["subject"] === "string" ? draft["subject"] : "",
    body: typeof draft["body"] === "string" ? draft["body"] : "",
    attachments: strings(draft["attachments"]),
    contentHash: hash,
  };
}

async function executeSend(
  api: GmailApi,
  args: Readonly<Record<string, unknown>>,
  context: Parameters<ExternalWriteAdapter["execute"]>[2],
): Promise<WriteAttemptOutcome> {
  const shown = snapshotOf(context.preview);
  if (shown === null) {
    return {
      kind: "rejected",
      error: "internal",
      message: "Nothing was sent: the card could not be read.",
    };
  }
  let draft: DraftContent;
  try {
    draft = await readDraft(api, String(args["draftId"]));
    // 所有者确认的是建卡那一刻的草稿：之后在 Gmail 里被改过就不发
    if ((await draftContentHash(draft)) !== shown.contentHash) {
      return {
        kind: "rejected",
        error: "not_allowed",
        message:
          "Nothing was sent: the draft was changed in Gmail after the owner reviewed it. Ask the owner to review it again.",
      };
    }
    checkSendable(draft, effectiveOf(draft, args), args);
  } catch (error) {
    return preconditionRejection(error);
  }
  if (draft.attachments.length === 0) {
    // 用卡上确认的内容重写草稿（纯文本、保留线程头）：发出的正好是所有者看到的那份
    const effective = effectiveOf(draft, args);
    const updated = await attempt(() =>
      updateDraft(api, {
        draftId: draft.draftId,
        threadId: draft.threadId,
        raw: rawMessageOf({
          ...effective,
          inReplyTo: draft.inReplyTo,
          references: draft.references,
        }),
      }),
    );
    if (
      updated.kind !== "response" ||
      updated.response.status < 200 ||
      updated.response.status >= 300
    ) {
      // 还没发出：重写失败（含结果不明）都确定没寄出
      return {
        kind: "rejected",
        error: updated.kind === "error" ? updated.error : "connector_unavailable",
        message: "Nothing was sent: the draft could not be prepared for sending.",
      };
    }
  }
  if (!context.submit()) return { kind: "unresolved" };
  return settle(await attempt(() => sendDraft(api, draft.draftId)), "email");
}

type Attempt =
  | { readonly kind: "response"; readonly response: GmailWriteResponse }
  | { readonly kind: "error"; readonly error: ExternalWriteFailure; readonly message: string }
  | { readonly kind: "unresolved" };

/** 发请求：限速（本地桶没放行）/ 401 两次 = 确定没生效；其余异常（5xx / 429 / 网络）结果不明。 */
async function attempt(run: () => Promise<GmailWriteResponse>): Promise<Attempt> {
  try {
    return { kind: "response", response: await run() };
  } catch (error) {
    if (
      error instanceof ConnectorToolError &&
      (error.code === "connector_rate_limited" || error.code === "connection_unavailable")
    ) {
      return {
        kind: "error",
        error: error.code as ExternalWriteFailure,
        message: (error as Error).message,
      };
    }
    return { kind: "unresolved" };
  }
}

function settle(result: Attempt, what: "draft" | "email"): WriteAttemptOutcome {
  const nothing = what === "draft" ? "Nothing was saved" : "Nothing was sent";
  if (result.kind === "unresolved") return { kind: "unresolved" };
  if (result.kind === "error") {
    return { kind: "rejected", error: result.error, message: `${nothing}: ${result.message}.` };
  }
  const { status, id } = result.response;
  if (status >= 200 && status < 300) return { kind: "applied", objectId: id ?? "" };
  if (status === 404 || status === 410) {
    return {
      kind: "rejected",
      error: "not_found",
      message: `${nothing}: the draft no longer exists.`,
    };
  }
  if (status === 403) {
    return {
      kind: "rejected",
      error: "needs_scope",
      message: `${nothing}: Gmail refused it (permission). The owner may need to grant write access again.`,
    };
  }
  return {
    kind: "rejected",
    error: "invalid_input",
    message: `${nothing}: Gmail rejected the request.`,
  };
}

function preconditionRejection(error: unknown): WriteAttemptOutcome {
  if (error instanceof GmailPreconditionError) {
    return {
      kind: "rejected",
      error: /no longer exists/.test(error.message) ? "not_found" : "not_allowed",
      message: `Nothing was sent: ${error.message}.`,
    };
  }
  if (error instanceof ConnectorToolError) {
    const known = error as ConnectorToolError<string>;
    return {
      kind: "rejected",
      error:
        known.code === "connection_unavailable" || known.code === "connector_rate_limited"
          ? known.code
          : "connector_unavailable",
      message: `Nothing was sent: ${known.message}.`,
    };
  }
  return { kind: "rejected", error: "connector_unavailable", message: "Nothing was sent." };
}
