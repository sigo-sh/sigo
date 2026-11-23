import type { z } from "zod";

import {
  buildConnectorReadOutput,
  ConnectorToolError,
  toConnectorToolFailure,
} from "@sigla/agent-tooling";

import type { Connection } from "../../../domain/connections/connection";
import type { DriveRequestFilesCardWire } from "../../../domain/connectors/google-drive/driveCards";
import {
  DRIVE_READ_MAX_CHARS,
  DRIVE_READ_ROWS_MAX,
  driveFileKindOf,
  GOOGLE_DRIVE_CONNECTOR_ID,
  GOOGLE_DRIVE_TOOL_NAMES,
  ListFilesInputSchema,
  ListFilesOutputSchema,
  quoteSheetName,
  ReadFileInputSchema,
  ReadFileOutputSchema,
  RequestFilesInputSchema,
  type GoogleDriveReadToolName,
} from "../../../domain/connectors/google-drive/googleDriveTools";
import {
  exportDocMarkdown,
  getValues,
  sheetTitles,
  type DriveApi,
} from "../../../infrastructure/connectors/google-drive/googleDriveApi";
import type { DriveFile } from "../../../infrastructure/sqlite/repositories/connections/DriveFileRepository";
import type { CalendarReadResult } from "../google-calendar/googleCalendarReads";

// `google_drive__*` 读 tool 的用例（SIGLA-2401，ADR-0291 §3.3）：bot 的视野 = 连接的文件清单（所有者在 Picker 里选的 + bot 建的），
// 清单之外的 id 一律拒（即使 Google 那边这个 app 碰巧看得到）。Doc 出 markdown，Sheet 出制表符分隔的行。失败作为 `{ error, message }`
// 结果回给模型（不中断本轮），消息不含上游原文与凭据。

export interface DriveReadContext {
  readonly api: DriveApi;
  readonly connection: Connection;
  /** 连接的文件清单（DB 的权威视图）。 */
  readonly files: {
    list(connectionId: string): DriveFile[];
    get(connectionId: string, fileId: string): DriveFile | null;
  };
  readonly title: string;
  readonly now: () => number;
  /** 该 bot 在 Drive 上有多个连接时，本次用的连接别名。 */
  readonly alias?: string;
}

function inputOf<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ConnectorToolError(
      "invalid_input",
      issue === undefined
        ? "invalid input"
        : `${issue.path.join(".") || "input"}: ${issue.message}`,
    );
  }
  return parsed.data;
}

/** 「去选文件」卡（ADR-0291 §3.3）。 */
export function requestFilesCard(connection: Connection, title: string): DriveRequestFilesCardWire {
  return {
    kind: "google_drive.request_files",
    connectionId: connection.connectionId,
    connectorId: GOOGLE_DRIVE_CONNECTOR_ID,
    title,
    alias: connection.alias,
  };
}

/** 单元格显示值 → 一格文本（制表符 / 换行换成空格，免得拆坏行列）。 */
function cellText(cell: unknown): string {
  if (typeof cell === "string") return cell.replace(/[\t\r\n]+/g, " ");
  if (typeof cell === "number" || typeof cell === "boolean") return String(cell);
  return "";
}

export async function runGoogleDriveRead(
  name: GoogleDriveReadToolName,
  rawInput: unknown,
  context: DriveReadContext,
): Promise<CalendarReadResult> {
  try {
    const built = await read(name, rawInput, context);
    return { ...built, errorCode: null, reauthConnectionId: null };
  } catch (error) {
    const failure = toConnectorToolFailure(error, context.title);
    return {
      output: failure,
      errorCode: failure.error,
      taintSources: [],
      reauthConnectionId: null,
    };
  }
}

async function read(name: GoogleDriveReadToolName, rawInput: unknown, context: DriveReadContext) {
  const { connection } = context;
  const envelope = () => ({
    asOf: new Date(context.now()).toISOString(),
    connector: GOOGLE_DRIVE_CONNECTOR_ID,
    ...(context.alias === undefined ? {} : { connection: context.alias }),
  });
  switch (name) {
    case GOOGLE_DRIVE_TOOL_NAMES.listFiles: {
      inputOf(ListFilesInputSchema, rawInput);
      const files = context.files.list(connection.connectionId).map((file) => ({
        fileId: file.fileId,
        name: file.name,
        kind: driveFileKindOf(file.mimeType),
        source: file.source,
        shared: file.shared,
      }));
      return buildConnectorReadOutput(ListFilesOutputSchema, {
        envelope: envelope(),
        body: { files, cards: [] },
        origin: { kind: "connector", ref: name },
      });
    }
    case GOOGLE_DRIVE_TOOL_NAMES.requestFiles: {
      inputOf(RequestFilesInputSchema, rawInput);
      return {
        output: {
          ...envelope(),
          status: "card_shown",
          message:
            "A card to choose Google Drive files is now shown to the owner. Wait for them to pick; then call google_drive__list_files again.",
          cards: [requestFilesCard(connection, context.title)],
        },
        taintSources: [],
      };
    }
    case GOOGLE_DRIVE_TOOL_NAMES.readFile: {
      const input = inputOf(ReadFileInputSchema, rawInput);
      const file = context.files.get(connection.connectionId, input.fileId);
      if (file === null) {
        throw new ConnectorToolError(
          "invalid_input",
          "that file is not available to this bot; call google_drive__list_files, or google_drive__request_files to ask the owner to choose it",
        );
      }
      const kind = driveFileKindOf(file.mimeType);
      if (kind === "other") {
        throw new ConnectorToolError(
          "invalid_input",
          "only Google Docs and Google Sheets can be read",
        );
      }
      if (kind === "doc") {
        const markdown = await exportDocMarkdown(context.api, file.fileId);
        return buildConnectorReadOutput(ReadFileOutputSchema, {
          envelope: {
            ...envelope(),
            ...(markdown.length > DRIVE_READ_MAX_CHARS
              ? { truncated: { shown: DRIVE_READ_MAX_CHARS, total: markdown.length } }
              : {}),
          },
          body: { fileId: file.fileId, kind, name: file.name, content: markdown, cards: [] },
          origin: { kind: "connector", ref: file.fileId },
        });
      }
      const sheets = await sheetTitles(context.api, file.fileId);
      const [first] = sheets;
      const range = input.range ?? (first === undefined ? undefined : quoteSheetName(first));
      if (range === undefined) {
        throw new ConnectorToolError("invalid_input", "that spreadsheet has no sheets");
      }
      const values = await getValues(context.api, file.fileId, range);
      const shown = values.values.slice(0, DRIVE_READ_ROWS_MAX);
      return buildConnectorReadOutput(ReadFileOutputSchema, {
        envelope: {
          ...envelope(),
          ...(values.values.length > shown.length
            ? { truncated: { shown: shown.length, total: values.values.length } }
            : {}),
        },
        body: {
          fileId: file.fileId,
          kind,
          name: file.name,
          sheets,
          range: values.range,
          rows: shown.map((row) => row.map(cellText).join("\t")).join("\n"),
          rowCount: shown.length,
          cards: [],
        },
        origin: { kind: "connector", ref: file.fileId },
      });
    }
  }
}
