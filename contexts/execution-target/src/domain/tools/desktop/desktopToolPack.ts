import { z } from "zod";

import {
  capabilityGate,
  registerCardKinds,
  type BuiltinToolPack,
  type ToolFacts,
} from "@sigla/agent-tooling";

import { COMPUTER_GATE } from "../computer/computerToolPack";
import {
  DESKTOP_COMMAND_LIST_TOOL,
  DESKTOP_COMMAND_OUTPUT_TOOL,
  DESKTOP_COMMAND_STOP_TOOL,
  desktopCommandListDescription,
  DesktopCommandListInputSchema,
  desktopCommandOutputDescription,
  DesktopCommandOutputInputSchema,
  desktopCommandStopDescription,
  DesktopCommandStopInputSchema,
} from "./desktopBackgroundCommands";
import {
  DESKTOP_BROWSER_ACT_TOOL,
  desktopBrowserActDescription,
  DesktopBrowserActInputSchema,
} from "./desktopBrowserAct";
import {
  DESKTOP_BROWSER_READ_TOOL,
  desktopBrowserReadDescription,
  DesktopBrowserReadInputSchema,
} from "./desktopBrowserRead";
import {
  DESKTOP_BROWSER_SCREENSHOT_TOOL,
  desktopBrowserScreenshotDescription,
  DesktopBrowserScreenshotInputSchema,
} from "./desktopBrowserScreenshot";
import {
  DESKTOP_BROWSER_TABS_TOOL,
  desktopBrowserTabsDescription,
  DesktopBrowserTabsInputSchema,
} from "./desktopBrowserTabs";
import { DESKTOP_RUN_TOOL, desktopRunDescription, DesktopRunInputSchema } from "./desktopCommands";
import {
  DESKTOP_COPY_TO_COMPUTER_TOOL,
  DESKTOP_LIST_FILES_TOOL,
  DESKTOP_READ_FILE_TOOL,
  DESKTOP_WRITE_FILE_TOOL,
  desktopCopyToComputerDescription,
  DesktopCopyToComputerInputSchema,
  desktopListFilesDescription,
  DesktopListFilesInputSchema,
  desktopReadFileDescription,
  DesktopReadFileInputSchema,
  desktopWriteFileDescription,
  DesktopWriteFileInputSchema,
} from "./desktopFiles";

// `desktop` 包（规格 `docs/bot/desktop-node.md` §3，ADR-0261 §1 / ADR-0274 §2）：「用户自己的 Mac」，与云电脑同属
// `execution` 层、各占一个包。浏览器四件（标签 / 读 / 截图 / 动作）在 SIGLA-2250 全开；文件三件（列 / 读 / 写）在
// SIGLA-2254；前台命令 `desktop__run` 在 SIGLA-2255；后台命令（`background` + 读输出 / 停止 / 列表）在 SIGLA-2256；
// `desktop__copy_to_computer` 在 SIGLA-2257（另需云电脑权益）。
//
// - 全部工具都是 `unattended`（含读）：推导 `recovery: report`、不建 Approval（授权归执行器的动作确认，ADR-0274 §11）；
// - 输出恒 untrusted，调用即污染（`taintSource: { kind: "desktop" }`）；
// - 可见性只看「至少一台电脑开着开关」（能力门 {@link DESKTOP_GATE}），不看在线 / 停用 / 信任；
// - 常驻集定额（ADR-0294 §2，SIGLA-2388 按行为 eval 定）：读页 / 读文件 / 跑命令常驻，其余（标签、截图、页面动作、列 / 写文件、
//   复制到云电脑、后台命令读输出 / 停 / 列）deferred，首次用到经 `tool_search` 加载（后台命令唤起的 Run 也挂 `tool_search`）。

/**
 * 桌面节点能力门（ADR-0261 §5）：至少一台电脑开着「允许 Bot 使用这台电脑」；Routine 只认它绑定的那一台（SIGLA-2259）。在线 / 停用 /
 * 信任都不关门。
 */
export const DESKTOP_GATE = capabilityGate("execution-target.desktop");

/** 桌面节点包产的卡（ADR-0261 §8 / ADR-0274 §3 / ADR-0277 §8）。 */
export const DESKTOP_CARD_KINDS = registerCardKinds("desktop", [
  "desktop.browser",
  "desktop.confirmation",
  "desktop.file",
  "desktop.command",
  "desktop.background",
]);

const DESKTOP_FACTS = {
  layer: "execution",
  networks: ["mainnet", "testnet"],
  exposure: "direct",
  concurrency: "parallel",
  // `desktop_command`：后台命令结束唤起的 Run 要能读它的输出（ADR-0277 §6）。
  // `routine`：绑定了电脑的 Routine 可用浏览器 / 文件 / 前台命令（SIGLA-2259，规格 §6，ADR-0267 §2 / ADR-0274 §9）；
  // 可见性另由能力门按这条 Routine 的绑定现算。
  sources: ["user", "desktop_command", "routine"],
  taintSource: { kind: "desktop" },
  cardKinds: [],
  requires: [DESKTOP_GATE],
} as const satisfies Partial<ToolFacts>;

/**
 * 后台命令三件与 `copy_to_computer` 不给 Routine：
 * - 后台命令：Routine 不能起（`background: true` 回 `invalid_input`），读 / 停 / 列也就没有意义（ADR-0277 §7）；
 * - `copy_to_computer` 落的是云电脑，另需这条 Routine 打开「允许使用云电脑」并有 `bot.computer`（ADR-0267 §2）。Routine 的云电脑
 *   开关（ADR-0259 §1）还没实现（`computer` 包同因只给 `user`），所以这条对 Routine 暂时不可见。
 */
const DESKTOP_NOT_FOR_ROUTINE_FACTS = {
  ...DESKTOP_FACTS,
  sources: ["user", "desktop_command"],
} as const satisfies Partial<ToolFacts>;

/** 回给模型的结果外壳（成功 / 错误共用一个宽松形状；出口处不逐字段校验）。 */
export const DesktopToolOutputSchema = z.looseObject({
  asOf: z.iso.datetime().optional(),
  snapshot: z
    .looseObject({
      tabId: z.string(),
      url: z.string(),
      title: z.string(),
      capturedAt: z.string(),
      text: z.string().optional(),
      image: z
        .looseObject({ mediaType: z.string(), data: z.string(), sizeBytes: z.int() })
        .optional(),
    })
    .optional(),
  tabs: z
    .array(
      z.looseObject({ tabId: z.string(), url: z.string(), title: z.string(), active: z.boolean() }),
    )
    .optional(),
  page: z.looseObject({ tabId: z.string(), url: z.string(), title: z.string() }).optional(),
  // 快照 / 读文件按字符截断；列表按原因截断（条数 / 遍历预算）。
  truncated: z
    .union([
      z.looseObject({ shownChars: z.int(), totalChars: z.int() }),
      z.looseObject({ reason: z.enum(["max_entries", "budget"]) }),
    ])
    .optional(),
  // 文件三件（SIGLA-2254）：路径 / 列表 / 正文都是 nonce 包裹的文本。
  dir: z.string().optional(),
  path: z.string().optional(),
  count: z.int().optional(),
  content: z.string().optional(),
  offset: z.int().optional(),
  totalLines: z.int().optional(),
  nextOffset: z.int().optional(),
  binary: z.literal(true).optional(),
  sizeBytes: z.int().optional(),
  mime: z.string().optional(),
  overwrote: z.boolean().optional(),
  // `desktop__copy_to_computer`（SIGLA-2257）：落到云电脑里的路径（nonce 包裹）。
  computerPath: z.string().optional(),
  // 命令（SIGLA-2255）：命令 / cwd / 输出都是 nonce 包裹的文本；超时错误也带已产生的输出。
  command: z.string().optional(),
  cwd: z.string().optional(),
  exitCode: z.int().optional(),
  durationMs: z.int().optional(),
  leftoverProcesses: z.int().optional(),
  // 后台命令（SIGLA-2256）：启动回 id / 开始时间；读输出回状态 + 游标；列表回本 bot 的后台命令。
  background: z.literal(true).optional(),
  commandId: z.string().optional(),
  startedAt: z.string().optional(),
  state: z.string().optional(),
  killedReason: z.string().optional(),
  nextCursor: z.int().optional(),
  skippedBytes: z.int().optional(),
  commands: z.array(z.unknown()).optional(),
  cards: z.array(z.unknown()).optional(),
  error: z.string().optional(),
  message: z.string().optional(),
});

export const DESKTOP_TOOL_PACK: BuiltinToolPack = {
  id: "desktop",
  layer: "execution",
  tools: [
    {
      name: DESKTOP_BROWSER_TABS_TOOL,
      description: desktopBrowserTabsDescription(),
      input: DesktopBrowserTabsInputSchema,
      output: DesktopToolOutputSchema,
      facts: {
        ...DESKTOP_FACTS,
        exposure: "deferred",
        effect: "unattended",
        cardKinds: ["desktop.confirmation"],
      },
    },
    {
      name: DESKTOP_BROWSER_READ_TOOL,
      description: desktopBrowserReadDescription(),
      input: DesktopBrowserReadInputSchema,
      output: DesktopToolOutputSchema,
      facts: {
        ...DESKTOP_FACTS,
        effect: "unattended",
        cardKinds: ["desktop.browser", "desktop.confirmation"],
      },
    },
    {
      name: DESKTOP_BROWSER_SCREENSHOT_TOOL,
      description: desktopBrowserScreenshotDescription(),
      input: DesktopBrowserScreenshotInputSchema,
      output: DesktopToolOutputSchema,
      facts: {
        ...DESKTOP_FACTS,
        exposure: "deferred",
        effect: "unattended",
        cardKinds: ["desktop.browser", "desktop.confirmation"],
      },
    },
    {
      name: DESKTOP_BROWSER_ACT_TOOL,
      description: desktopBrowserActDescription(),
      input: DesktopBrowserActInputSchema,
      output: DesktopToolOutputSchema,
      facts: {
        ...DESKTOP_FACTS,
        exposure: "deferred",
        effect: "unattended",
        cardKinds: ["desktop.confirmation"],
      },
    },
    {
      name: DESKTOP_LIST_FILES_TOOL,
      description: desktopListFilesDescription(),
      input: DesktopListFilesInputSchema,
      output: DesktopToolOutputSchema,
      facts: {
        ...DESKTOP_FACTS,
        exposure: "deferred",
        effect: "unattended",
        cardKinds: ["desktop.file", "desktop.confirmation"],
      },
    },
    {
      name: DESKTOP_READ_FILE_TOOL,
      description: desktopReadFileDescription(),
      input: DesktopReadFileInputSchema,
      output: DesktopToolOutputSchema,
      facts: {
        ...DESKTOP_FACTS,
        effect: "unattended",
        cardKinds: ["desktop.file", "desktop.confirmation"],
      },
    },
    {
      name: DESKTOP_WRITE_FILE_TOOL,
      description: desktopWriteFileDescription(),
      input: DesktopWriteFileInputSchema,
      output: DesktopToolOutputSchema,
      facts: {
        ...DESKTOP_FACTS,
        exposure: "deferred",
        effect: "unattended",
        cardKinds: ["desktop.file", "desktop.confirmation"],
      },
    },
    {
      // 落的是云电脑：除桌面节点开关外还要 `bot.computer`（ADR-0266 §3）。
      name: DESKTOP_COPY_TO_COMPUTER_TOOL,
      description: desktopCopyToComputerDescription(),
      input: DesktopCopyToComputerInputSchema,
      output: DesktopToolOutputSchema,
      facts: {
        ...DESKTOP_NOT_FOR_ROUTINE_FACTS,
        exposure: "deferred",
        effect: "unattended",
        cardKinds: ["desktop.file", "desktop.confirmation"],
        requires: [DESKTOP_GATE, COMPUTER_GATE],
      },
    },
    {
      name: DESKTOP_RUN_TOOL,
      description: desktopRunDescription(),
      input: DesktopRunInputSchema,
      output: DesktopToolOutputSchema,
      facts: {
        ...DESKTOP_FACTS,
        effect: "unattended",
        cardKinds: ["desktop.command", "desktop.background", "desktop.confirmation"],
      },
    },
    {
      name: DESKTOP_COMMAND_OUTPUT_TOOL,
      description: desktopCommandOutputDescription(),
      input: DesktopCommandOutputInputSchema,
      output: DesktopToolOutputSchema,
      facts: { ...DESKTOP_NOT_FOR_ROUTINE_FACTS, exposure: "deferred", effect: "unattended" },
    },
    {
      name: DESKTOP_COMMAND_STOP_TOOL,
      description: desktopCommandStopDescription(),
      input: DesktopCommandStopInputSchema,
      output: DesktopToolOutputSchema,
      facts: { ...DESKTOP_NOT_FOR_ROUTINE_FACTS, exposure: "deferred", effect: "unattended" },
    },
    {
      name: DESKTOP_COMMAND_LIST_TOOL,
      description: desktopCommandListDescription(),
      input: DesktopCommandListInputSchema,
      output: DesktopToolOutputSchema,
      facts: { ...DESKTOP_NOT_FOR_ROUTINE_FACTS, exposure: "deferred", effect: "unattended" },
    },
  ],
};

export const DESKTOP_TOOL_NAMES = [
  DESKTOP_BROWSER_TABS_TOOL,
  DESKTOP_BROWSER_READ_TOOL,
  DESKTOP_BROWSER_SCREENSHOT_TOOL,
  DESKTOP_BROWSER_ACT_TOOL,
  DESKTOP_LIST_FILES_TOOL,
  DESKTOP_READ_FILE_TOOL,
  DESKTOP_WRITE_FILE_TOOL,
  DESKTOP_COPY_TO_COMPUTER_TOOL,
  DESKTOP_RUN_TOOL,
  DESKTOP_COMMAND_OUTPUT_TOOL,
  DESKTOP_COMMAND_STOP_TOOL,
  DESKTOP_COMMAND_LIST_TOOL,
] as const;
export type DesktopToolName = (typeof DESKTOP_TOOL_NAMES)[number];
