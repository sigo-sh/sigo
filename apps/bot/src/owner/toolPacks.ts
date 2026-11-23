import {
  createToolRegistry,
  insertToolsAfter,
  TOOL_SEARCH_NAME,
  type ToolRegistration,
  type ToolRegistryOptions,
} from "@sigla/agent-tooling";
import { BOT_FACTS_EXTENSIONS, CORE_CARD_KINDS, CORE_TOOL_PACK } from "@sigla/bot/server";
import {
  CUSTOM_MCP_CARD_KIND_REGISTRATION,
  EXTERNAL_WRITE_FACTS_EXTENSION,
  GMAIL_CARD_KINDS,
  GMAIL_CONNECTOR,
  GOOGLE_CALENDAR_CARD_KINDS,
  GOOGLE_CALENDAR_CONNECTOR,
  GOOGLE_DRIVE_CARD_KINDS,
  GOOGLE_DRIVE_CONNECTOR,
  insertConnectionGrantTool,
  NOTION_CARD_KINDS,
  NOTION_CONNECTOR,
  TELEGRAM_CARD_KINDS,
  TELEGRAM_CONNECTOR,
} from "@sigla/connectors/server";
import {
  COMPUTER_CARD_KINDS,
  COMPUTER_FACTS_EXTENSION,
  COMPUTER_GATE,
  COMPUTER_TOOL_PACK,
  DESKTOP_CARD_KINDS,
  DESKTOP_GATE,
  DESKTOP_TOOL_PACK,
} from "@sigla/execution-target/server";
import { insertRoutinesTools, LIST_ROUTINES_TOOL } from "@sigla/routines/server";
import { SKILLS_TOOL_PACK } from "@sigla/skills/server";
import { STRATEGY_CARD_KINDS, STRATEGY_TOOL_PACK } from "@sigla/strategy/server";
import { HL_CARD_KINDS, HL_CONNECTOR } from "@sigla/trade-execution/server";

import { OWNER_APPROVAL_KIND_SPECS } from "./approvalKindSpecs";

/**
 * 核心包 + 各能力并回核心那一组的 tool（`tool_search` 分组名单按注册单位分组，并入后给模型的定义序与分组名逐字不变）：
 * connectors 的连接授予提议并回原位（画像退役之后），routines 的 tool 并回原位（`propose_routine*` 在画像退役之后，`list_routines` 在连接授予提议之后），
 * strategy 的紧跟 `list_routines`
 * （在 `thread_search` 之前），skills 的紧跟 `tool_search`。
 */
export const BOT_CORE_TOOL_PACK = insertToolsAfter(
  insertToolsAfter(
    insertRoutinesTools(insertConnectionGrantTool(CORE_TOOL_PACK)),
    LIST_ROUTINES_TOOL,
    STRATEGY_TOOL_PACK.tools,
  ),
  TOOL_SEARCH_NAME,
  SKILLS_TOOL_PACK.tools,
);

/**
 * Worker 的 tool 装配（ADR-0221 §1 / ADR-0288 §2）：列 Connector 清单与内置包、不列 tool，加 connector = 加一份清单 + 一行。
 * 模块加载即跑装配期断言，不过即 Worker 启动失败。注册序即 tool 定义序（hl → 网页 → propose → 云电脑 → 桌面节点），动它会改
 * prompt 前缀（`toolDefinitions.snapshot.test.ts` 钉住）；两个执行端包排最后（SIGLA-2196 / 2246），没有云电脑权益 / 没有电脑
 * 开着开关的所有者前缀不变。
 */
export const BOT_TOOL_REGISTRATIONS: readonly ToolRegistration[] = [
  HL_CONNECTOR,
  // skills 的 tool 并进核心那一组、紧跟 `tool_search`：`tool_search` 的分组名单按注册单位分组，并入后给模型的定义序与分组名逐字不变
  //（`toolDefinitions.snapshot.test.ts` 钉住；将来要给 skills 单开一组，是一次有意的 prompt 前缀变更）。
  // strategy 的 tool 并回核心包原位（紧跟 `list_routines`、在 `thread_search` 之前，SIG-145）
  // routines 的 tool 并回核心包原位（`propose_routine*` 在画像退役之后，`list_routines` 在连接授予提议之后）
  BOT_CORE_TOOL_PACK,
  COMPUTER_TOOL_PACK,
  DESKTOP_TOOL_PACK,
  // 外部服务 connector（SIGLA-2391 起）：恒 deferred，只在授予了的 bot 的 `tool_search` 名单里出现，排最后不动常驻前缀。
  GOOGLE_CALENDAR_CONNECTOR,
  // Google Drive（SIGLA-2401）：drive.file + Picker 选的文件清单。
  GOOGLE_DRIVE_CONNECTOR,
  // Notion（SIGLA-2399）：官方远端 MCP + Sigla 叠加层。
  NOTION_CONNECTOR,
  // Telegram（SIGLA-2400）：平台 bot，account_link，只给所有者自己发消息。
  TELEGRAM_CONNECTOR,
  // Gmail（SIGLA-2402）：带发布闸，KV 没开放前只对 staging 白名单所有者可见。
  GMAIL_CONNECTOR,
];

/**
 * 注册表装配选项（ADR-0327 §3 / 规则四）：各包登记的卡片 kind（随包走、在组合根拼）、核心与能力提供的事实扩展、审批种类声明表、按 bot 定的
 * 名单门。云电脑与桌面节点按 bot 定（权益 / 电脑开关）：`tool_search` 名单按它们收窄；skill 两道门按 Run 定，不改名单（ADR-0307 §8）。
 */
export const BOT_REGISTRY_OPTIONS: ToolRegistryOptions = {
  cardKinds: [
    CORE_CARD_KINDS,
    HL_CARD_KINDS,
    COMPUTER_CARD_KINDS,
    DESKTOP_CARD_KINDS,
    GOOGLE_CALENDAR_CARD_KINDS,
    GOOGLE_DRIVE_CARD_KINDS,
    NOTION_CARD_KINDS,
    TELEGRAM_CARD_KINDS,
    GMAIL_CARD_KINDS,
    CUSTOM_MCP_CARD_KIND_REGISTRATION,
    STRATEGY_CARD_KINDS,
  ],
  extensions: [...BOT_FACTS_EXTENSIONS, EXTERNAL_WRITE_FACTS_EXTENSION, COMPUTER_FACTS_EXTENSION],
  approvalKinds: OWNER_APPROVAL_KIND_SPECS,
  listingGates: [COMPUTER_GATE, DESKTOP_GATE],
};

let botToolRegistryCache: ReturnType<typeof createToolRegistry> | undefined;

/**
 * 生产注册表：首次用到时才构建并缓存（装配期断言 + 全部 tool 契约的索引）。不在模块顶层建——Worker 每个 isolate 启动都要求值
 * 整个产物的顶层，启动 CPU 有硬上限（SIG-228 跟进）。
 */
export function botToolRegistry(): ReturnType<typeof createToolRegistry> {
  botToolRegistryCache ??= createToolRegistry(BOT_TOOL_REGISTRATIONS, BOT_REGISTRY_OPTIONS);
  return botToolRegistryCache;
}
