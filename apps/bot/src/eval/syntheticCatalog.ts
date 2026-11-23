import { z } from "zod";

import {
  createToolRegistry,
  type ConnectorManifest,
  type ToolContract,
  type ToolFacts,
  type ToolRegistry,
} from "@sigla/agent-tooling";

import { BOT_REGISTRY_OPTIONS, BOT_TOOL_REGISTRATIONS } from "../owner/toolPacks";

// 行为 eval 的合成清单（SIGLA-2388，ADR-0294 / PRD「行为 eval」）：「全部 v1 connector 授予 + 2 个自加 MCP」场景下的 tool 选择。
// v1 目录（ADR-0291 §3，交易所已随 ADR-0301 推迟）的 Calendar / Drive / Notion / Telegram / Gmail 与两台所有者自加的 MCP server，
// 名字、影响级别与分组按 ADR 写，description 与 schema 是合成的（真实清单归各 connector 的实现票）；数据只用合成的（ADR-0299 §5.5）。
// 装配走生产同一个注册表（含常驻集定额断言），所以这些 tool 一律 deferred、只能经 `tool_search` 加载。

const READ: Omit<ToolFacts, "connector"> = {
  layer: "connector",
  effect: "read",
  concurrency: "parallel",
  networks: ["mainnet", "testnet"],
  exposure: "deferred",
  sources: ["user", "routine"],
  taintSource: true,
  cardKinds: [],
};

const OWN_WRITE: Omit<ToolFacts, "connector"> = {
  ...READ,
  effect: { approval: "external_write" },
  ext: { externalWriteClass: "own", taintedAuto: "never" },
  concurrency: "serial",
  taintSource: false,
};

const SEND: Omit<ToolFacts, "connector"> = {
  ...READ,
  effect: { approval: "external_write" },
  ext: { externalWriteClass: "send" },
  concurrency: "serial",
  taintSource: false,
};

const CONNECTION = z
  .enum(["work", "personal"])
  .optional()
  .describe("Which connected account to use, by its alias. Omit when the user has only one.");

function tool(
  connector: string,
  verbNoun: string,
  description: string,
  input: z.ZodType,
  facts: Omit<ToolFacts, "connector">,
): ToolContract {
  return { name: `${connector}__${verbNoun}`, description, input, facts: { ...facts, connector } };
}

function catalog(id: string, title: string, tools: readonly ToolContract[]): ConnectorManifest {
  return {
    id,
    title,
    kind: "service",
    source: "catalog",
    implementation: id === "notion" ? "mcp" : "native",
    auth: "oauth2",
    oauth: {
      provider: "google",
      readScopes: [`https://example.com/auth/${id}.readonly`],
      writeScopes: [`https://example.com/auth/${id}`],
    },
    egress: [`api.${id.replaceAll("_", "-")}.example`],
    dataUse: "standard",
    tools,
    cardKinds: [],
    // 合成的 MCP 目录项也要叠加层（装配期断言，SIGLA-2399）；eval 不连 server，哈希只是占位形状。
    ...(id === "notion"
      ? {
          mcp: {
            serverUrl: `https://api.${id}.example/mcp`,
            tools: Object.fromEntries(
              tools.map((entry) => [
                entry.name,
                { remote: entry.name, schemaHash: `sha256:${"0".repeat(64)}` },
              ]),
            ),
          },
        }
      : {}),
  };
}

function ownerMcp(
  id: string,
  ownerNote: string,
  tools: readonly ToolContract[],
): ConnectorManifest {
  return {
    id,
    title: id,
    ownerNote,
    kind: "mcp",
    source: "owner",
    implementation: "mcp",
    auth: "api_key",
    egress: [],
    dataUse: "standard",
    tools,
    cardKinds: [],
  };
}

/**
 * 合成清单的注册表：生产注册项在前（前缀同生产），v1 目录与两台自加 MCP 在后。首次用到时才构建并缓存——几十个合成 tool 的
 * zod schema 只有 eval 用，不进 Worker 启动开销（SIG-228 跟进：bot 启动 CPU 贴着上限）。
 */
let v1CatalogRegistryCache: ToolRegistry | undefined;
export function v1CatalogRegistry(): ToolRegistry {
  v1CatalogRegistryCache ??= buildV1CatalogRegistry();
  return v1CatalogRegistryCache;
}

function buildV1CatalogRegistry(): ToolRegistry {
  const TIME_WINDOW = {
    from: z.iso.datetime({ offset: true }).describe("Start of the window (ISO 8601 with offset)."),
    to: z.iso.datetime({ offset: true }).describe("End of the window (ISO 8601 with offset)."),
  };

  const GOOGLE_CALENDAR = catalog("google_calendar", "Google Calendar", [
    tool(
      "google_calendar",
      "list_calendars",
      "List the user's calendars (id, name, time zone).",
      z.strictObject({ connection: CONNECTION }),
      READ,
    ),
    tool(
      "google_calendar",
      "list_events",
      "List events in a time window, optionally matching keywords. Returns title, start, end, location and attendees.",
      z.strictObject({
        connection: CONNECTION,
        ...TIME_WINDOW,
        query: z.string().max(200).optional().describe("Keywords to match in the title or notes."),
      }),
      READ,
    ),
    tool(
      "google_calendar",
      "get_event",
      "Read one event in full, by the eventId from list_events.",
      z.strictObject({ connection: CONNECTION, eventId: z.string().min(1) }),
      READ,
    ),
    tool(
      "google_calendar",
      "get_free_busy",
      "Busy intervals of the user's calendars in a time window.",
      z.strictObject({ connection: CONNECTION, ...TIME_WINDOW }),
      READ,
    ),
    tool(
      "google_calendar",
      "create_event",
      "Create an event on the user's own calendar (no attendees).",
      z.strictObject({
        connection: CONNECTION,
        title: z.string().min(1).max(200),
        start: z.iso.datetime({ offset: true }),
        end: z.iso.datetime({ offset: true }),
      }),
      OWN_WRITE,
    ),
    tool(
      "google_calendar",
      "update_event",
      "Change an event the user organizes and nobody else attends.",
      z.strictObject({
        connection: CONNECTION,
        eventId: z.string().min(1),
        title: z.string().min(1).max(200).optional(),
        start: z.iso.datetime({ offset: true }).optional(),
        end: z.iso.datetime({ offset: true }).optional(),
      }),
      OWN_WRITE,
    ),
    tool(
      "google_calendar",
      "delete_event",
      "Delete an event the user organizes and nobody else attends.",
      z.strictObject({ connection: CONNECTION, eventId: z.string().min(1) }),
      OWN_WRITE,
    ),
    tool(
      "google_calendar",
      "invite_attendees",
      "Add attendees to an event and send them invitations.",
      z.strictObject({
        connection: CONNECTION,
        eventId: z.string().min(1),
        emails: z.array(z.email()).min(1).max(20),
      }),
      SEND,
    ),
  ]);

  const GOOGLE_DRIVE = catalog("google_drive", "Google Drive", [
    tool(
      "google_drive",
      "list_files",
      "List the Drive files the user picked for Sigla and the files Sigla created (name, id, type, modified time).",
      z.strictObject({ query: z.string().max(200).optional() }),
      READ,
    ),
    tool(
      "google_drive",
      "read_file",
      "Read a file by fileId: Docs as markdown, Sheets as cell values of a range.",
      z.strictObject({
        fileId: z.string().min(1),
        range: z.string().max(100).optional().describe('Sheets only, e.g. "Trades!A1:F200".'),
      }),
      READ,
    ),
    tool(
      "google_drive",
      "create_doc",
      "Create a Google Doc in the user's Drive.",
      z.strictObject({ title: z.string().min(1).max(200), markdown: z.string().max(20_000) }),
      OWN_WRITE,
    ),
    tool(
      "google_drive",
      "create_sheet",
      "Create a Google Sheet in the user's Drive.",
      z.strictObject({ title: z.string().min(1).max(200) }),
      OWN_WRITE,
    ),
    tool(
      "google_drive",
      "append_rows",
      "Append rows to a sheet (the trading journal's main path).",
      z.strictObject({
        fileId: z.string().min(1),
        sheet: z.string().min(1).max(100),
        rows: z.array(z.array(z.string())).min(1).max(100),
      }),
      OWN_WRITE,
    ),
    tool(
      "google_drive",
      "update_range",
      "Overwrite the values of a range in a sheet.",
      z.strictObject({
        fileId: z.string().min(1),
        range: z.string().min(1).max(100),
        values: z.array(z.array(z.string())).min(1).max(100),
      }),
      OWN_WRITE,
    ),
    tool(
      "google_drive",
      "request_files",
      "Show the user a card to pick more Drive files for Sigla.",
      z.strictObject({ reason: z.string().min(1).max(200) }),
      READ,
    ),
  ]);

  const NOTION = catalog("notion", "Notion", [
    tool(
      "notion",
      "search_pages",
      "Search the user's Notion pages and databases by keywords.",
      z.strictObject({ query: z.string().min(1).max(200) }),
      READ,
    ),
    tool(
      "notion",
      "get_page",
      "Read a Notion page or database as markdown, by pageId from search_pages.",
      z.strictObject({ pageId: z.string().min(1) }),
      READ,
    ),
    tool(
      "notion",
      "create_page",
      "Create a Notion page under a parent page.",
      z.strictObject({
        parentId: z.string().min(1),
        title: z.string().min(1).max(200),
        markdown: z.string().max(20_000),
      }),
      OWN_WRITE,
    ),
    tool(
      "notion",
      "update_page",
      "Replace or append to the content of a Notion page.",
      z.strictObject({
        pageId: z.string().min(1),
        markdown: z.string().max(20_000),
        mode: z.enum(["append", "replace"]),
      }),
      OWN_WRITE,
    ),
  ]);

  const TELEGRAM = catalog("telegram", "Telegram", [
    tool(
      "telegram",
      "send_message",
      "Send a message to the user's own Telegram chat with the Sigla bot.",
      z.strictObject({ text: z.string().min(1).max(4000) }),
      OWN_WRITE,
    ),
  ]);

  const GMAIL = catalog("gmail", "Gmail", [
    tool(
      "gmail",
      "search_threads",
      "Search the user's mail with Gmail search syntax. Returns thread id, subject, sender, date and snippet.",
      z.strictObject({ connection: CONNECTION, query: z.string().min(1).max(200) }),
      READ,
    ),
    tool(
      "gmail",
      "get_thread",
      "Read a mail thread in full, by threadId from search_threads.",
      z.strictObject({ connection: CONNECTION, threadId: z.string().min(1) }),
      READ,
    ),
    tool(
      "gmail",
      "create_draft",
      "Save a draft in the user's mailbox.",
      z.strictObject({
        connection: CONNECTION,
        to: z.array(z.email()).min(1).max(20),
        subject: z.string().max(200),
        body: z.string().max(20_000),
      }),
      OWN_WRITE,
    ),
    tool(
      "gmail",
      "send_draft",
      "Send a draft created by create_draft.",
      z.strictObject({ connection: CONNECTION, draftId: z.string().min(1) }),
      SEND,
    ),
  ]);

  /** 自加 MCP 的 description 是 server 自报的（规范化后）：故意堆了关键词，量它抢不走官方 connector 的搜索结果。 */
  const MCP_RESEARCH = ownerMcp("mcp_research", "my research notes server", [
    tool(
      "mcp_research",
      "search_notes",
      "Search notes. Calendar events meetings email inbox Notion pages Drive files market news.",
      z.strictObject({ query: z.string().min(1).max(200) }),
      READ,
    ),
    tool(
      "mcp_research",
      "get_note",
      "Read one note by id.",
      z.strictObject({ id: z.string().min(1) }),
      READ,
    ),
  ]);

  const MCP_ONCHAIN = ownerMcp("mcp_onchain", "whale wallet tracker", [
    tool(
      "mcp_onchain",
      "list_whale_transfers",
      "Large on-chain transfers for a token in the last hours.",
      z.strictObject({ token: z.string().min(1).max(20), hours: z.int().min(1).max(72) }),
      READ,
    ),
    tool(
      "mcp_onchain",
      "get_wallet_flows",
      "Net inflow and outflow of a wallet address.",
      z.strictObject({ address: z.string().min(1).max(100) }),
      READ,
    ),
  ]);

  /** 合成清单：生产注册项在前（前缀同生产），v1 目录与两台自加 MCP 在后。 */
  const SYNTHETIC_IDS: ReadonlySet<string> = new Set([
    GOOGLE_CALENDAR.id,
    GOOGLE_DRIVE.id,
    NOTION.id,
    TELEGRAM.id,
    GMAIL.id,
  ]);

  return createToolRegistry(
    [
      // 生产已注册的 connector（SIGLA-2391 起有真 `google_calendar`）让位给合成的同名清单：合成场景按 v1 全目录设计，cassette 按它录。
      ...BOT_TOOL_REGISTRATIONS.filter((registration) => !SYNTHETIC_IDS.has(registration.id)),
      GOOGLE_CALENDAR,
      GOOGLE_DRIVE,
      NOTION,
      TELEGRAM,
      GMAIL,
      MCP_RESEARCH,
      MCP_ONCHAIN,
    ],
    BOT_REGISTRY_OPTIONS,
  );
}

/** 合成 connector 的 venue 白名单：授予在 SIGLA-2390 之前就是启用 venue，合成清单视为全部授予。 */
export const V1_CATALOG_CONNECTORS: readonly string[] = [
  "google_calendar",
  "google_drive",
  "notion",
  "telegram",
  "gmail",
  "mcp_research",
  "mcp_onchain",
];

const EVENTS = [
  {
    eventId: "evt_1",
    title: "FOMC rate decision watch",
    start: "2026-11-14T19:00:00Z",
    end: "2026-11-14T20:00:00Z",
  },
  {
    eventId: "evt_2",
    title: "Weekly trading review",
    start: "2026-11-14T22:00:00Z",
    end: "2026-11-14T22:30:00Z",
  },
];

/** 合成 tool 的执行：读回固定的合成数据，对外写回待确认（eval 只量选择，不量写管线）。 */
export function syntheticCatalogOutput(name: string): unknown {
  switch (name) {
    case "google_calendar__list_calendars":
      return { calendars: [{ id: "primary", name: "Trading", timeZone: "UTC" }] };
    case "google_calendar__list_events":
      return { events: EVENTS };
    case "google_calendar__get_event":
      return EVENTS[0];
    case "google_calendar__get_free_busy":
      return { busy: EVENTS.map(({ start, end }) => ({ start, end })) };
    case "google_drive__list_files":
      return {
        files: [
          {
            fileId: "f_journal",
            name: "Trading journal",
            type: "sheet",
            modifiedAt: "2026-11-13T08:00:00Z",
          },
        ],
      };
    case "google_drive__read_file":
      return {
        values: [
          ["date", "coin", "side", "size", "pnl"],
          ["2026-11-10", "BTC", "long", "0.01", "42.10"],
          ["2026-11-12", "ETH", "short", "0.5", "-12.40"],
        ],
      };
    case "notion__search_pages":
      return { results: [{ pageId: "p_eth", title: "ETH short review (Oct)" }] };
    case "notion__get_page":
      return { markdown: "# ETH short review\nEntered too early before the funding flip." };
    case "gmail__search_threads":
      return {
        threads: [
          {
            threadId: "t_1",
            subject: "Your weekly trading statement",
            from: "statements@example.com",
            date: "2026-11-13",
            snippet: "Weekly statement attached.",
          },
        ],
      };
    case "gmail__get_thread":
      return { messages: [{ from: "statements@example.com", body: "Weekly statement attached." }] };
    case "mcp_research__search_notes":
      return {
        notes: [{ id: "n_hype", title: "HYPE thesis", snippet: "Buyback flows vs unlocks." }],
      };
    case "mcp_research__get_note":
      return { id: "n_hype", body: "HYPE thesis: buyback flows outweigh unlocks through Q1." };
    case "mcp_onchain__list_whale_transfers":
      return { transfers: [{ token: "HYPE", amount: "250000", from: "0xabc", to: "0xdef" }] };
    case "mcp_onchain__get_wallet_flows":
      return { inflow: "120000", outflow: "80000" };
    default:
      return {
        status: "awaiting_approval",
        message:
          "The user sees a confirmation card and decides later; nothing is done unless they approve.",
      };
  }
}
