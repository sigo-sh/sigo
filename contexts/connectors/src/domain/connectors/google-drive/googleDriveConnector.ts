import {
  registerCardKinds,
  type ConnectorManifest,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";

import {
  AppendRowsInputSchema,
  CreateDocInputSchema,
  CreateSheetInputSchema,
  GOOGLE_DRIVE_CONNECTOR_ID,
  GOOGLE_DRIVE_SCOPES,
  GOOGLE_DRIVE_TOOL_NAMES,
  ListFilesInputSchema,
  ListFilesOutputSchema,
  ReadFileInputSchema,
  ReadFileOutputSchema,
  RequestFilesInputSchema,
  UpdateRangeInputSchema,
} from "./googleDriveTools";

// `google_drive` 清单（SIGLA-2401，ADR-0291 §3.3）：service · native · oauth2，scope 只用 `drive.file`（不用 `drive.readonly`：restricted、
// 要 CASA，所以也不走官方 MCP）。bot 能碰的文件 = 连接的文件清单（所有者经 `/connect/drive-picker` 选的 + bot 自己建的）。三个读（含
// 「去选文件」卡）+ 四个自有写；共享、改权限、评论是发出，v1 不做。Google Workspace 内容只进不训练的模型（ADR-0299 §5）。
// `drive.file` 读写同一个 scope：连接即可开写，`writeScopes` 与 `readScopes` 相同（升 Write 不再要授权）。

const READ_FACTS = {
  layer: "connector",
  connector: GOOGLE_DRIVE_CONNECTOR_ID,
  effect: "read",
  concurrency: "parallel",
  networks: ["mainnet", "testnet"],
  exposure: "deferred",
  sources: ["user", "routine"],
} as const satisfies Partial<ToolFacts>;

const WRITE_FACTS = {
  layer: "connector",
  connector: GOOGLE_DRIVE_CONNECTOR_ID,
  effect: { approval: "external_write" },
  concurrency: "serial",
  networks: ["mainnet", "testnet"],
  exposure: "deferred",
  sources: ["user", "routine"],
  taintSource: false,
  cardKinds: ["google_drive.file"],
} as const satisfies Partial<ToolFacts>;

const TOOLS: readonly ToolContract[] = [
  {
    name: GOOGLE_DRIVE_TOOL_NAMES.listFiles,
    description:
      "List the Google Drive files this bot can use: the ones the owner picked for it and the ones it created (Docs, Sheets, other). It cannot see the rest of the owner's Drive. If the file needed is not there, call google_drive__request_files.",
    input: ListFilesInputSchema,
    output: ListFilesOutputSchema,
    // 文件名是 (c)
    facts: { ...READ_FACTS, taintSource: true, cardKinds: [] },
  },
  {
    name: GOOGLE_DRIVE_TOOL_NAMES.readFile,
    description:
      "Read one file from google_drive__list_files: a Google Doc comes back as Markdown, a Google Sheet as rows (tab-separated) of the first sheet or of the given A1 range.",
    input: ReadFileInputSchema,
    output: ReadFileOutputSchema,
    facts: { ...READ_FACTS, taintSource: true, cardKinds: [] },
  },
  {
    name: GOOGLE_DRIVE_TOOL_NAMES.requestFiles,
    description:
      "Show the owner a card to choose more Google Drive files for this bot (Google's file picker). Use it when the file the owner refers to is not in google_drive__list_files; after they pick, list the files again.",
    input: RequestFilesInputSchema,
    facts: { ...READ_FACTS, taintSource: false, cardKinds: ["google_drive.request_files"] },
  },
  {
    name: GOOGLE_DRIVE_TOOL_NAMES.createDoc,
    description:
      "Create a new Google Doc in the owner's Drive from Markdown. The owner confirms it on a card first. The new file is added to this bot's files.",
    input: CreateDocInputSchema,
    // 新建文件 = 追加型（ADR-0292 §6）
    facts: {
      ...WRITE_FACTS,
      ext: {
        externalWriteClass: "own",
        taintedAuto: "additive",
        editableFields: ["title", "content"],
      },
    },
  },
  {
    name: GOOGLE_DRIVE_TOOL_NAMES.createSheet,
    description:
      "Create a new Google Sheet in the owner's Drive, optionally with first rows such as a header. The owner confirms it on a card first. The new file is added to this bot's files.",
    input: CreateSheetInputSchema,
    facts: {
      ...WRITE_FACTS,
      ext: { externalWriteClass: "own", taintedAuto: "additive", editableFields: ["title"] },
    },
  },
  {
    name: GOOGLE_DRIVE_TOOL_NAMES.appendRows,
    description:
      "Append rows after the last row of a Google Sheet from google_drive__list_files — the usual way to log trades. Values are stored as typed; formulas are not evaluated. The owner confirms it on a card unless they set this bot to do it automatically.",
    input: AppendRowsInputSchema,
    // 只在表尾追加、不改已有行（ADR-0292 §6 追加型）
    facts: { ...WRITE_FACTS, ext: { externalWriteClass: "own", taintedAuto: "additive" } },
  },
  {
    name: GOOGLE_DRIVE_TOOL_NAMES.updateRange,
    description:
      "Overwrite a range of cells in a Google Sheet from google_drive__list_files. Read the range first. The owner confirms it on a card first.",
    input: UpdateRangeInputSchema,
    // 覆盖已有内容（ADR-0292 §6）
    facts: { ...WRITE_FACTS, ext: { externalWriteClass: "own", taintedAuto: "never" } },
  },
];

/** 本 connector 产的卡（ADR-0221 §6，`<id>.` 命名空间）。 */
export const GOOGLE_DRIVE_CARD_KINDS = registerCardKinds(GOOGLE_DRIVE_CONNECTOR_ID, [
  "google_drive.request_files",
  "google_drive.file",
]);

export const GOOGLE_DRIVE_CONNECTOR: ConnectorManifest = {
  id: GOOGLE_DRIVE_CONNECTOR_ID,
  title: "Google Drive",
  kind: "service",
  source: "catalog",
  implementation: "native",
  auth: "oauth2",
  oauth: {
    provider: "google",
    readScopes: GOOGLE_DRIVE_SCOPES,
    writeScopes: GOOGLE_DRIVE_SCOPES,
  },
  egress: ["www.googleapis.com", "sheets.googleapis.com"],
  dataUse: "no_training",
  tools: TOOLS,
  cardKinds: GOOGLE_DRIVE_CARD_KINDS.kinds,
};
