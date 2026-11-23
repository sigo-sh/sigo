import { z } from "zod";

import { patternText, serviceEnvelopeShape, untrustedText } from "@sigla/agent-tooling";

// `google_drive` 的 tool 契约（SIGLA-2401，ADR-0291 §3.3）：scope 只用 `drive.file`——bot 只看得到所有者在 Google Picker 里选中的文件
// 和它自己建的文件（连接的文件清单）。Docs 读出 markdown（Drive export），Sheets 读写走 Sheets API v4。字段分级（ADR-0292 §2）：文件
// id、类型、是否共享是 (a)，文件名、表名、正文、单元格是 (c)。写进表格一律 `RAW`：值按原样存、不解析公式（`=IMAGE("…"&A1)` 这类
// 公式能把表里内容带出去，注入内容不能借追加行触发它）。
// 判官：https://developers.google.com/workspace/drive/api/guides/ref-export-formats ·
// https://developers.google.com/workspace/drive/api/guides/manage-uploads ·
// https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append ·
// https://developers.google.com/workspace/sheets/api/reference/rest/v4/ValueInputOption

export const GOOGLE_DRIVE_CONNECTOR_ID = "google_drive";

export const GOOGLE_DRIVE_TOOL_NAMES = {
  listFiles: "google_drive__list_files",
  readFile: "google_drive__read_file",
  requestFiles: "google_drive__request_files",
  createDoc: "google_drive__create_doc",
  createSheet: "google_drive__create_sheet",
  appendRows: "google_drive__append_rows",
  updateRange: "google_drive__update_range",
} as const;
export type GoogleDriveToolName =
  (typeof GOOGLE_DRIVE_TOOL_NAMES)[keyof typeof GOOGLE_DRIVE_TOOL_NAMES];

/** 自有写（ADR-0291 §3.3「文档内容写入算自有写」）。 */
export const GOOGLE_DRIVE_WRITE_TOOL_NAMES = [
  GOOGLE_DRIVE_TOOL_NAMES.createDoc,
  GOOGLE_DRIVE_TOOL_NAMES.createSheet,
  GOOGLE_DRIVE_TOOL_NAMES.appendRows,
  GOOGLE_DRIVE_TOOL_NAMES.updateRange,
] as const;
export type GoogleDriveWriteToolName = (typeof GOOGLE_DRIVE_WRITE_TOOL_NAMES)[number];
export type GoogleDriveReadToolName = Exclude<GoogleDriveToolName, GoogleDriveWriteToolName>;

export function isGoogleDriveTool(name: string): name is GoogleDriveToolName {
  return (Object.values(GOOGLE_DRIVE_TOOL_NAMES) as string[]).includes(name);
}

export function isGoogleDriveWriteTool(name: string): name is GoogleDriveWriteToolName {
  return (GOOGLE_DRIVE_WRITE_TOOL_NAMES as readonly string[]).includes(name);
}

export function isGoogleDriveReadTool(name: string): name is GoogleDriveReadToolName {
  return isGoogleDriveTool(name) && !isGoogleDriveWriteTool(name);
}

/** `drive.file` 唯一要的 scope：读写都覆盖（non-sensitive），所以开写不用增量授权。 */
export const GOOGLE_DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.file"] as const;

/** 身份类 scope（Google 回的 scope 串里可能是简写或 userinfo 全名）：Picker token 允许捎带。 */
const PICKER_IDENTITY_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/userinfo.email",
] as const;

/**
 * 能不能把这个连接的 access token 交给浏览器里的 Picker（SIGLA-2380 review 第 6 条）：scope 只含 `drive.file` 与身份类才行——带了别的
 *（Calendar / Gmail 经增量授权并进来的）就拒，页面上的 token 不能读到 Drive 以外的东西。
 */
export function pickerTokenScopesAllowed(scopes: readonly string[]): boolean {
  const allowed = new Set<string>([...GOOGLE_DRIVE_SCOPES, ...PICKER_IDENTITY_SCOPES]);
  return scopes.every((scope) => allowed.has(scope));
}

/** Drive 文件 id：base64url 字符。 */
export const DRIVE_FILE_ID_PATTERN = /^[A-Za-z0-9_-]{10,200}$/;

export const DRIVE_MIME_TYPES = {
  doc: "application/vnd.google-apps.document",
  sheet: "application/vnd.google-apps.spreadsheet",
} as const;

/** 文件类型：只有 Docs 与 Sheets 能读写，其余选中了也只列出。 */
export const DRIVE_FILE_KINDS = ["doc", "sheet", "other"] as const;
export type DriveFileKind = (typeof DRIVE_FILE_KINDS)[number];

export function driveFileKindOf(mimeType: string): DriveFileKind {
  if (mimeType === DRIVE_MIME_TYPES.doc) return "doc";
  if (mimeType === DRIVE_MIME_TYPES.sheet) return "sheet";
  return "other";
}

/** 文件进清单的来路：所有者在 Picker 里选的 / bot 建的。 */
export const DRIVE_FILE_SOURCES = ["picked", "created"] as const;
export type DriveFileSource = (typeof DRIVE_FILE_SOURCES)[number];

/** 一个连接的文件清单上限（Picker 一次选多个，累计到这里为止）。 */
export const DRIVE_FILES_MAX = 100;
export const DRIVE_NAME_MAX = 200;
/** 建文档的 markdown 上限：一次写一篇的量，卡上能看完。 */
export const DRIVE_DOC_CONTENT_MAX = 20_000;
/** 读 Doc 的结果上限（进模型前另有单 tool 截断）。 */
export const DRIVE_READ_MAX_CHARS = 20_000;
/** 一次写 / 读多少行、多少列、单元格多长。 */
export const DRIVE_ROWS_MAX = 100;
export const DRIVE_COLUMNS_MAX = 26;
export const DRIVE_CELL_MAX = 1_000;
export const DRIVE_READ_ROWS_MAX = 500;
/** A1 表示法（可带表名）：`Trades!A1:F20` / `'Trade log'!A:A` / `A1:C3`。 */
export const DRIVE_RANGE_MAX = 120;
const RANGE_PATTERN = /^[^\n\r\t]{1,120}$/;

const FileIdInput = z
  .string()
  .regex(DRIVE_FILE_ID_PATTERN, "fileId must be a file id from google_drive__list_files")
  .describe("File id from google_drive__list_files.");

/** 单元格：字符串 / 数字 / 布尔，按原样存（`RAW`，不解析公式）。 */
const CellInput = z.union([z.string().max(DRIVE_CELL_MAX), z.number().finite(), z.boolean()]);
const RowsInput = z
  .array(z.array(CellInput).min(1).max(DRIVE_COLUMNS_MAX))
  .min(1)
  .max(DRIVE_ROWS_MAX);

// ── list_files ───────────────────────────────────────────────────────────────

export const ListFilesInputSchema = z.strictObject({});

export const ListFilesOutputSchema = z.strictObject({
  ...serviceEnvelopeShape(GOOGLE_DRIVE_CONNECTOR_ID),
  files: z.array(
    z.strictObject({
      fileId: patternText(DRIVE_FILE_ID_PATTERN),
      /** 文件名：所有者或别人起的，(c)。 */
      name: untrustedText({ maxChars: DRIVE_NAME_MAX }),
      kind: z.enum(DRIVE_FILE_KINDS),
      source: z.enum(DRIVE_FILE_SOURCES),
      /** 别人也看得到（共享出去 / 别人的文件）：写进去会被别人看到。 */
      shared: z.boolean(),
    }),
  ),
});

// ── read_file ────────────────────────────────────────────────────────────────

export const ReadFileInputSchema = z.strictObject({
  fileId: FileIdInput,
  range: z
    .string()
    .regex(RANGE_PATTERN)
    .max(DRIVE_RANGE_MAX)
    .optional()
    .describe(
      "Sheets only: the range to read in A1 notation, e.g. Trades!A1:F50. Omit to read the first sheet. Ignored for Docs.",
    ),
});
export type ReadFileInput = z.output<typeof ReadFileInputSchema>;

export const ReadFileOutputSchema = z.strictObject({
  ...serviceEnvelopeShape(GOOGLE_DRIVE_CONNECTOR_ID),
  fileId: patternText(DRIVE_FILE_ID_PATTERN),
  kind: z.enum(["doc", "sheet"]),
  name: untrustedText({ maxChars: DRIVE_NAME_MAX }),
  /** Doc：markdown 正文。 */
  content: untrustedText({ maxChars: DRIVE_READ_MAX_CHARS }).optional(),
  /** Sheet：表里所有 tab 的名字。 */
  sheets: z.array(untrustedText({ maxChars: 100 })).optional(),
  /** Sheet：实际读到的范围（Google 规范化后的 A1，带表名）。 */
  range: untrustedText({ maxChars: DRIVE_RANGE_MAX + 40 }).optional(),
  /** Sheet：读到的行，一行一个制表符分隔的行文本。 */
  rows: untrustedText({ maxChars: DRIVE_READ_MAX_CHARS }).optional(),
  rowCount: z.int().min(0).optional(),
});

// ── request_files ────────────────────────────────────────────────────────────

export const RequestFilesInputSchema = z.strictObject({});

// ── 自有写 ────────────────────────────────────────────────────────────────────

export const CreateDocInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(DRIVE_NAME_MAX).describe("Document title."),
  content: z
    .string()
    .max(DRIVE_DOC_CONTENT_MAX)
    .default("")
    .describe("Document body in Markdown; Google converts it to a Google Doc."),
});
export type CreateDocInput = z.output<typeof CreateDocInputSchema>;

export const CreateSheetInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(DRIVE_NAME_MAX).describe("Spreadsheet title."),
  rows: RowsInput.optional().describe(
    "Optional first rows (e.g. a header row). Values are stored as typed; formulas are not evaluated.",
  ),
});
export type CreateSheetInput = z.output<typeof CreateSheetInputSchema>;

export const AppendRowsInputSchema = z.strictObject({
  fileId: FileIdInput,
  sheet: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(RANGE_PATTERN)
    .optional()
    .describe("Sheet (tab) name to append to. Omit to use the first sheet."),
  rows: RowsInput.describe(
    "Rows to add after the last row of the table. Values are stored as typed; formulas are not evaluated.",
  ),
});
export type AppendRowsInput = z.output<typeof AppendRowsInputSchema>;

export const UpdateRangeInputSchema = z.strictObject({
  fileId: FileIdInput,
  range: z
    .string()
    .regex(RANGE_PATTERN)
    .max(DRIVE_RANGE_MAX)
    .describe("Range in A1 notation to overwrite, e.g. Trades!B5:C5."),
  values: RowsInput.describe(
    "The new values, row by row; they replace what is there. Formulas are not evaluated.",
  ),
});
export type UpdateRangeInput = z.output<typeof UpdateRangeInputSchema>;

/** 表名在 A1 里的写法：一律加单引号（内部单引号写两遍），中文 / 空格 / 数字开头的表名都安全。 */
export function quoteSheetName(name: string): string {
  return `'${name.replaceAll("'", "''")}'`;
}

/** 写入单元格的文本（惰性内容检查用）。 */
export function cellTexts(rows: unknown): string[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) =>
    Array.isArray(row)
      ? row.flatMap((cell) => (typeof cell === "string" && cell !== "" ? [cell] : []))
      : [],
  );
}
