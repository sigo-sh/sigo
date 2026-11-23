import { z } from "zod";

import { ConnectorToolError, type ServiceConnectorErrorCode } from "@sigla/agent-tooling";

import type { ConnectorHttp } from "../../../application/connectors/connectorHttp";
import { DRIVE_MIME_TYPES } from "../../../domain/connectors/google-drive/googleDriveTools";

// Drive API v3 + Sheets API v4 的防腐层（SIGLA-2401，ADR-0288 §12）：wire 解码 + 映射。宽松解码（Google 加字段不该让 tool 失败），
// 必需字段缺了算上游形状漂移（`connector_unavailable`）。读失败抛 {@link ConnectorToolError}；写只回 HTTP 状态与对方的对象 id，由用例
// 按「生效 / 确定没生效」判（429 / 5xx / 网络错误由 `ConnectorHttp` 抛出 = 结果不明）。
// 判官：https://developers.google.com/workspace/drive/api/reference/rest/v3/files ·
// https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export ·
// https://developers.google.com/workspace/drive/api/guides/manage-uploads（multipart，Markdown 导入为 Google Docs）·
// https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/create ·
// https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values

export interface DriveApi {
  readonly http: ConnectorHttp;
  /** `https://www.googleapis.com`（Drive 在 `/drive/v3`，上传在 `/upload/drive/v3`）。 */
  readonly apiBaseUrl: string;
  /** `https://sheets.googleapis.com`。 */
  readonly sheetsBaseUrl: string;
  readonly signal?: AbortSignal;
}

const FileWire = z.looseObject({
  id: z.string(),
  name: z.string().default(""),
  mimeType: z.string().default(""),
  shared: z.boolean().optional(),
  ownedByMe: z.boolean().optional(),
  trashed: z.boolean().optional(),
});

export interface DriveFileMeta {
  readonly fileId: string;
  readonly name: string;
  readonly mimeType: string;
  /** 别人也看得到（共享过 / 不是所有者自己的文件）。 */
  readonly shared: boolean;
  readonly trashed: boolean;
}

const SpreadsheetWire = z.looseObject({
  spreadsheetId: z.string().optional(),
  sheets: z
    .array(z.looseObject({ properties: z.looseObject({ title: z.string() }).optional() }))
    .default([]),
});

const ValuesWire = z.looseObject({
  range: z.string().optional(),
  values: z.array(z.array(z.unknown())).default([]),
});

function fail(code: ServiceConnectorErrorCode, message: string) {
  return new ConnectorToolError<ServiceConnectorErrorCode>(code, message);
}

/** 读的 4xx 映射：404 = 不存在或这个 app 看不到（`drive.file` 下没选过的文件也是 404）；403 = 权限或配额。 */
function rejectStatus(status: number, what: string): never {
  if (status === 404 || status === 410) throw fail("invalid_input", `${what} was not found`);
  if (status === 403) {
    throw fail("connector_unavailable", "Google Drive refused the request (permission or quota)");
  }
  throw fail("invalid_input", `Google Drive rejected the request for ${what}`);
}

function parse<T extends z.ZodType>(schema: T, json: unknown): z.output<T> {
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw fail("connector_unavailable", "the Google Drive response could not be read");
  }
  return parsed.data;
}

function signalOf(api: DriveApi) {
  return api.signal === undefined ? {} : { signal: api.signal };
}

function fileUrl(api: DriveApi, fileId: string, suffix = ""): URL {
  return new URL(`${api.apiBaseUrl}/drive/v3/files/${encodeURIComponent(fileId)}${suffix}`);
}

function spreadsheetUrl(api: DriveApi, spreadsheetId: string, suffix = ""): string {
  return `${api.sheetsBaseUrl}/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}${suffix}`;
}

/** 文件元数据（名字、类型、是否共享）。`drive.file` 下这个 app 看不到的文件回 404。 */
export async function getFileMeta(api: DriveApi, fileId: string): Promise<DriveFileMeta> {
  const url = fileUrl(api, fileId);
  url.searchParams.set("fields", "id,name,mimeType,shared,ownedByMe,trashed");
  url.searchParams.set("supportsAllDrives", "true");
  const response = await api.http.request({ method: "GET", url: url.toString(), ...signalOf(api) });
  if (response.status !== 200) rejectStatus(response.status, "that file");
  const wire = parse(FileWire, response.json);
  return {
    fileId: wire.id,
    name: wire.name,
    mimeType: wire.mimeType,
    // 别人的文件（`ownedByMe: false`）或共享过的，都算别人看得到；字段缺省按看得到（宁严）。
    shared: wire.shared !== false || wire.ownedByMe !== true,
    trashed: wire.trashed === true,
  };
}

/** Google Doc 导出为 Markdown（Drive export，`text/markdown`）。 */
export async function exportDocMarkdown(api: DriveApi, fileId: string): Promise<string> {
  const url = fileUrl(api, fileId, "/export");
  url.searchParams.set("mimeType", "text/markdown");
  const response = await api.http.request({ method: "GET", url: url.toString(), ...signalOf(api) });
  if (response.status !== 200) rejectStatus(response.status, "that document");
  return response.text;
}

/** 表里各 tab 的名字（按顺序）。 */
export async function sheetTitles(api: DriveApi, spreadsheetId: string): Promise<string[]> {
  const url = new URL(spreadsheetUrl(api, spreadsheetId));
  url.searchParams.set("fields", "sheets.properties.title");
  const response = await api.http.request({ method: "GET", url: url.toString(), ...signalOf(api) });
  if (response.status !== 200) rejectStatus(response.status, "that spreadsheet");
  return parse(SpreadsheetWire, response.json).sheets.flatMap((sheet) =>
    sheet.properties === undefined ? [] : [sheet.properties.title],
  );
}

/** 读一个范围的值（显示值，按行）。 */
export async function getValues(
  api: DriveApi,
  spreadsheetId: string,
  range: string,
): Promise<{ readonly range: string; readonly values: readonly (readonly unknown[])[] }> {
  const url = new URL(spreadsheetUrl(api, spreadsheetId, `/values/${encodeURIComponent(range)}`));
  url.searchParams.set("majorDimension", "ROWS");
  url.searchParams.set("valueRenderOption", "FORMATTED_VALUE");
  const response = await api.http.request({ method: "GET", url: url.toString(), ...signalOf(api) });
  if (response.status === 400) {
    throw fail("invalid_input", "that range is not valid for this spreadsheet");
  }
  if (response.status !== 200) rejectStatus(response.status, "that spreadsheet");
  const wire = parse(ValuesWire, response.json);
  return { range: wire.range ?? range, values: wire.values };
}

// ── 写 ───────────────────────────────────────────────────────────────────────

export interface DriveWriteResponse {
  readonly status: number;
  /** 2xx 时对方的文件 id；其余 null。 */
  readonly fileId: string | null;
}

export type SheetCell = string | number | boolean;

const MULTIPART_BOUNDARY = "sigla-drive-upload-7f3a9c";

/** 新建 Google Doc：multipart 上传 Markdown，元数据里给 Docs 的 mimeType 让 Google 转换。 */
export async function createDoc(
  api: DriveApi,
  input: { readonly title: string; readonly markdown: string },
): Promise<DriveWriteResponse> {
  const url = new URL(`${api.apiBaseUrl}/upload/drive/v3/files`);
  url.searchParams.set("uploadType", "multipart");
  url.searchParams.set("fields", "id");
  const metadata = JSON.stringify({ name: input.title, mimeType: DRIVE_MIME_TYPES.doc });
  // 正文里出现分隔串会切坏请求体：分隔串固定、正文按原样，碰巧撞上的概率可忽略，但仍拒绝（确定没发出）。
  if (input.markdown.includes(`--${MULTIPART_BOUNDARY}`)) {
    return { status: 400, fileId: null };
  }
  const body = [
    `--${MULTIPART_BOUNDARY}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    metadata,
    `--${MULTIPART_BOUNDARY}`,
    "Content-Type: text/markdown; charset=UTF-8",
    "",
    input.markdown,
    `--${MULTIPART_BOUNDARY}--`,
    "",
  ].join("\r\n");
  const response = await api.http.request({
    method: "POST",
    url: url.toString(),
    raw: { contentType: `multipart/related; boundary=${MULTIPART_BOUNDARY}`, text: body },
    ...signalOf(api),
  });
  return { status: response.status, fileId: idOf(response.json, "id") };
}

function cellData(cell: SheetCell) {
  // `stringValue` 按字面存（不当公式），与 `RAW` 一致
  if (typeof cell === "number") return { userEnteredValue: { numberValue: cell } };
  if (typeof cell === "boolean") return { userEnteredValue: { boolValue: cell } };
  return { userEnteredValue: { stringValue: cell } };
}

/** 新建 Google Sheet（可带首几行）。 */
export async function createSpreadsheet(
  api: DriveApi,
  input: { readonly title: string; readonly rows: readonly (readonly SheetCell[])[] },
): Promise<DriveWriteResponse> {
  const body = {
    properties: { title: input.title },
    ...(input.rows.length === 0
      ? {}
      : {
          sheets: [
            {
              data: [
                {
                  startRow: 0,
                  startColumn: 0,
                  rowData: input.rows.map((row) => ({ values: row.map(cellData) })),
                },
              ],
            },
          ],
        }),
  };
  const response = await api.http.request({
    method: "POST",
    url: `${api.sheetsBaseUrl}/v4/spreadsheets`,
    body,
    ...signalOf(api),
  });
  return { status: response.status, fileId: idOf(response.json, "spreadsheetId") };
}

/** 在表尾追加行（`RAW`：不解析公式；`INSERT_ROWS`：插新行，不覆盖下面的内容）。 */
export async function appendValues(
  api: DriveApi,
  input: {
    readonly spreadsheetId: string;
    readonly range: string;
    readonly rows: readonly (readonly SheetCell[])[];
  },
): Promise<DriveWriteResponse> {
  const url = new URL(
    spreadsheetUrl(api, input.spreadsheetId, `/values/${encodeURIComponent(input.range)}:append`),
  );
  url.searchParams.set("valueInputOption", "RAW");
  url.searchParams.set("insertDataOption", "INSERT_ROWS");
  const response = await api.http.request({
    method: "POST",
    url: url.toString(),
    body: { majorDimension: "ROWS", values: input.rows },
    ...signalOf(api),
  });
  return { status: response.status, fileId: idOf(response.json, "spreadsheetId") };
}

/** 覆盖一个范围（`RAW`）。 */
export async function updateValues(
  api: DriveApi,
  input: {
    readonly spreadsheetId: string;
    readonly range: string;
    readonly rows: readonly (readonly SheetCell[])[];
  },
): Promise<DriveWriteResponse> {
  const url = new URL(
    spreadsheetUrl(api, input.spreadsheetId, `/values/${encodeURIComponent(input.range)}`),
  );
  url.searchParams.set("valueInputOption", "RAW");
  const response = await api.http.request({
    method: "PUT",
    url: url.toString(),
    body: { range: input.range, majorDimension: "ROWS", values: input.rows },
    ...signalOf(api),
  });
  return { status: response.status, fileId: idOf(response.json, "spreadsheetId") };
}

function idOf(json: unknown, key: string): string | null {
  if (typeof json !== "object" || json === null) return null;
  const value = (json as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}
