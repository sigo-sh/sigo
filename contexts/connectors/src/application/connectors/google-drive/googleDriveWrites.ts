import { ConnectorToolError } from "@sigla/agent-tooling";

import type { Connection } from "../../../domain/connections/connection";
import type {
  DriveFileCardWire,
  DriveWriteAction,
  ExternalWriteFailure,
} from "../../../domain/connectors/externalWrite";
import {
  AppendRowsInputSchema,
  cellTexts,
  CreateDocInputSchema,
  CreateSheetInputSchema,
  DRIVE_FILES_MAX,
  DRIVE_MIME_TYPES,
  driveFileKindOf,
  GOOGLE_DRIVE_TOOL_NAMES,
  isGoogleDriveWriteTool,
  quoteSheetName,
  UpdateRangeInputSchema,
  type GoogleDriveWriteToolName,
} from "../../../domain/connectors/google-drive/googleDriveTools";
import {
  appendValues,
  createDoc,
  createSpreadsheet,
  getFileMeta,
  sheetTitles,
  updateValues,
  type DriveApi,
  type DriveWriteResponse,
  type SheetCell,
} from "../../../infrastructure/connectors/google-drive/googleDriveApi";
import type { DriveFile } from "../../../infrastructure/sqlite/repositories/connections/DriveFileRepository";
import type {
  ExternalWriteAdapter,
  WriteAttemptOutcome,
  WriteContext,
} from "../externalWriteAdapters";

// `google_drive__*` 自有写（SIGLA-2401，ADR-0291 §3.3「文档内容写入算自有写」）：建 Doc / 建 Sheet（新文件，只有所有者看得到）、追加行
// / 改范围（只认连接文件清单里的 Sheet）。写入目标是不是「所有者独占」：新建恒是；已有文件看 Drive 的共享状态——共享过 / 别人的文件
// 按共享目标（`own_write_shared_target`），只走人审。建卡与执行前各向 Drive 核一次文件（期间可能被删 / 被共享出去）；自动执行的那一刻
// 发现文件已共享出去 → 不写（闸当时按旧状态判的）。新建的文件执行后进文件清单（`source: created`）。

const ACTIONS: Readonly<Record<GoogleDriveWriteToolName, DriveWriteAction>> = {
  [GOOGLE_DRIVE_TOOL_NAMES.createDoc]: "create_doc",
  [GOOGLE_DRIVE_TOOL_NAMES.createSheet]: "create_sheet",
  [GOOGLE_DRIVE_TOOL_NAMES.appendRows]: "append_rows",
  [GOOGLE_DRIVE_TOOL_NAMES.updateRange]: "update_range",
};

const SCHEMAS = {
  [GOOGLE_DRIVE_TOOL_NAMES.createDoc]: CreateDocInputSchema,
  [GOOGLE_DRIVE_TOOL_NAMES.createSheet]: CreateSheetInputSchema,
  [GOOGLE_DRIVE_TOOL_NAMES.appendRows]: AppendRowsInputSchema,
  [GOOGLE_DRIVE_TOOL_NAMES.updateRange]: UpdateRangeInputSchema,
} as const;

export interface DriveWriteDeps {
  /** 这个连接的已认证 Drive / Sheets 句柄；本环境没配 → null。 */
  readonly api: (context: WriteContext) => Promise<DriveApi | null>;
  readonly files: () => {
    get(connectionId: string, fileId: string): DriveFile | null;
    count(connectionId: string): number;
    upsert(file: Omit<DriveFile, "addedAt">): void;
    remove(connectionId: string, fileId: string): boolean;
  };
}

function tool(name: string): GoogleDriveWriteToolName {
  if (!isGoogleDriveWriteTool(name)) throw new Error(`"${name}" is not a drive write`);
  return name;
}

function targetsFile(name: GoogleDriveWriteToolName): boolean {
  return (
    name === GOOGLE_DRIVE_TOOL_NAMES.appendRows || name === GOOGLE_DRIVE_TOOL_NAMES.updateRange
  );
}

function rowsOf(value: unknown): SheetCell[][] {
  return Array.isArray(value) ? (value as SheetCell[][]) : [];
}

class DrivePreconditionError extends ConnectorToolError<string> {}

/**
 * 追加 / 改范围的前置：文件在清单里、是 Sheet、Drive 上还在（没进回收站）。回刷新后的那一项（名字与共享状态以 Drive 为准写回清单）。
 * 文件在 Drive 上没了 → 移出清单。
 */
async function sheetPrecondition(
  args: Readonly<Record<string, unknown>>,
  connection: Connection,
  api: DriveApi,
  deps: DriveWriteDeps,
): Promise<DriveFile> {
  const fileId = String(args["fileId"]);
  const files = deps.files();
  const listed = files.get(connection.connectionId, fileId);
  if (listed === null) {
    throw new DrivePreconditionError(
      "invalid_input",
      "that file is not available to this bot; call google_drive__list_files, or google_drive__request_files to ask the owner to choose it",
    );
  }
  if (driveFileKindOf(listed.mimeType) !== "sheet") {
    throw new DrivePreconditionError("invalid_input", "that file is not a Google Sheet");
  }
  let meta;
  try {
    meta = await getFileMeta(api, fileId);
  } catch (error) {
    if (error instanceof ConnectorToolError && error.code === "invalid_input") {
      files.remove(connection.connectionId, fileId);
      throw new DrivePreconditionError(
        "invalid_input",
        "that file no longer exists or is no longer shared with this bot",
      );
    }
    throw error;
  }
  if (meta.trashed) {
    throw new DrivePreconditionError("invalid_input", "that file is in the owner's trash");
  }
  const refreshed = { ...listed, name: meta.name, mimeType: meta.mimeType, shared: meta.shared };
  files.upsert(refreshed);
  return refreshed;
}

export function driveWriteAdapter(deps: DriveWriteDeps): ExternalWriteAdapter {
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
    handles: isGoogleDriveWriteTool,
    parseArgs: (name, input) => {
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
    },
    // 新建的文件只有所有者看得到；已有文件按清单里（上次向 Drive 核过的）共享状态判，不在清单里按共享（宁严）。
    ownSpace: (name, args, connection) => {
      if (!targetsFile(tool(name))) return true;
      const file = deps.files().get(connection.connectionId, String(args["fileId"]));
      return file !== null && !file.shared;
    },
    payloadTexts: (name, args) => {
      const texts = ["title", "content", "sheet", "range"].flatMap((key) => {
        const value = args[key];
        return typeof value === "string" && value !== "" ? [value] : [];
      });
      return [...texts, ...cellTexts(args["rows"]), ...cellTexts(args["values"])];
    },
    recipients: () => [],
    prepareCard: async (name, args, common, context) => {
      const action = ACTIONS[tool(name)];
      let file: DriveFileCardWire["file"] = null;
      if (targetsFile(tool(name))) {
        const refreshed = await sheetPrecondition(
          args,
          context.connection,
          await apiOf(context),
          deps,
        );
        file = { name: refreshed.name, shared: refreshed.shared };
      } else if (deps.files().count(context.connection.connectionId) >= DRIVE_FILES_MAX) {
        throw new DrivePreconditionError(
          "invalid_input",
          `this bot already has ${DRIVE_FILES_MAX} Google Drive files; ask the owner to remove some on the Connections page`,
        );
      }
      const card: DriveFileCardWire = {
        kind: "google_drive.file",
        action,
        connection: common.connection,
        send: false,
        file,
        editableFields: common.editableFields,
        offerAutoOwn: common.offerAutoOwn,
      };
      return card;
    },
    execute: async (name, args, context) => {
      const write = tool(name);
      let api: DriveApi;
      try {
        api = await apiOf(context);
      } catch {
        return {
          kind: "rejected",
          error: "connector_unavailable",
          message: `Nothing was changed: ${context.manifest.title} is not available right now.`,
        };
      }
      let range: string | null = null;
      if (targetsFile(write)) {
        try {
          const file = await sheetPrecondition(args, context.connection, api, deps);
          // 自动执行时文件已被共享出去：闸是按旧状态放行的，这次不写（ADR-0292 §6 共享目标只走人审）
          if (context.auto === true && file.shared) {
            return {
              kind: "rejected",
              error: "not_allowed",
              message:
                "Nothing was changed: the sheet is now shared with other people, so it is not changed automatically. Ask the owner to confirm it on a card.",
            };
          }
          range = await targetRange(write, args, api);
        } catch (error) {
          return preconditionRejection(error);
        }
      }
      if (!context.submit()) return { kind: "unresolved" };
      let response: DriveWriteResponse;
      try {
        response = await send(write, args, api, range);
      } catch (error) {
        // 限速在本地令牌桶就挡下了（没发出）；401 两次 = 对方拒绝。其余（5xx / 429 / 网络）结果不明，永不重发。
        if (
          error instanceof ConnectorToolError &&
          (error.code === "connector_rate_limited" || error.code === "connection_unavailable")
        ) {
          return {
            kind: "rejected",
            error: error.code as ExternalWriteFailure,
            message: `Nothing was changed: ${(error as Error).message}.`,
          };
        }
        return { kind: "unresolved" };
      }
      return settle(write, args, response, context.connection, deps);
    },
  };
}

/** 追加的目标：指定的 tab，或第一张表。改范围用入参原样。 */
async function targetRange(
  name: GoogleDriveWriteToolName,
  args: Readonly<Record<string, unknown>>,
  api: DriveApi,
): Promise<string> {
  if (name === GOOGLE_DRIVE_TOOL_NAMES.updateRange) return String(args["range"]);
  const sheet = args["sheet"];
  if (typeof sheet === "string") return quoteSheetName(sheet);
  const [first] = await sheetTitles(api, String(args["fileId"]));
  if (first === undefined) {
    throw new DrivePreconditionError("invalid_input", "that spreadsheet has no sheets");
  }
  return quoteSheetName(first);
}

function preconditionRejection(error: unknown): WriteAttemptOutcome {
  if (error instanceof DrivePreconditionError) {
    return {
      kind: "rejected",
      error: /not available|no longer exists/.test(error.message) ? "not_found" : "not_allowed",
      message: `Nothing was changed: ${error.message}.`,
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
      message: `Nothing was changed: ${known.message}.`,
    };
  }
  return { kind: "rejected", error: "connector_unavailable", message: "Nothing was changed." };
}

function send(
  name: GoogleDriveWriteToolName,
  args: Readonly<Record<string, unknown>>,
  api: DriveApi,
  range: string | null,
): Promise<DriveWriteResponse> {
  switch (name) {
    case GOOGLE_DRIVE_TOOL_NAMES.createDoc:
      return createDoc(api, {
        title: String(args["title"]),
        markdown: typeof args["content"] === "string" ? args["content"] : "",
      });
    case GOOGLE_DRIVE_TOOL_NAMES.createSheet:
      return createSpreadsheet(api, { title: String(args["title"]), rows: rowsOf(args["rows"]) });
    case GOOGLE_DRIVE_TOOL_NAMES.appendRows:
      return appendValues(api, {
        spreadsheetId: String(args["fileId"]),
        range: range ?? "",
        rows: rowsOf(args["rows"]),
      });
    case GOOGLE_DRIVE_TOOL_NAMES.updateRange:
      return updateValues(api, {
        spreadsheetId: String(args["fileId"]),
        range: range ?? String(args["range"]),
        rows: rowsOf(args["values"]),
      });
  }
}

function settle(
  name: GoogleDriveWriteToolName,
  args: Readonly<Record<string, unknown>>,
  response: DriveWriteResponse,
  connection: Connection,
  deps: DriveWriteDeps,
): WriteAttemptOutcome {
  if (response.status >= 200 && response.status < 300) {
    const created =
      name === GOOGLE_DRIVE_TOOL_NAMES.createDoc || name === GOOGLE_DRIVE_TOOL_NAMES.createSheet;
    const objectId = created ? (response.fileId ?? "") : String(args["fileId"]);
    // 新建的文件进 bot 的文件清单（之后能读、能追加）。
    if (created && objectId !== "") {
      deps.files().upsert({
        connectionId: connection.connectionId,
        fileId: objectId,
        name: String(args["title"]),
        mimeType:
          name === GOOGLE_DRIVE_TOOL_NAMES.createDoc
            ? DRIVE_MIME_TYPES.doc
            : DRIVE_MIME_TYPES.sheet,
        source: "created",
        shared: false,
      });
    }
    return { kind: "applied", objectId };
  }
  if (response.status === 404 || response.status === 410) {
    return {
      kind: "rejected",
      error: "not_found",
      message: "Nothing was changed: the file no longer exists.",
    };
  }
  if (response.status === 403) {
    return {
      kind: "rejected",
      error: "needs_scope",
      message:
        "Nothing was changed: Google Drive refused the write (permission). The owner may need to choose the file again.",
    };
  }
  return {
    kind: "rejected",
    error: "invalid_input",
    message: "Nothing was changed: Google Drive rejected the request (check the range and values).",
  };
}
