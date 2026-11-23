import { z } from "zod";

import { ExecutionTargetSchema, type ExecutionTarget } from "../executionTarget";

// `desktop` 包的卡（规格 `docs/bot/desktop-node.md` §3.1 / §4.3 / §10.6，ADR-0261 §8 / ADR-0274 §3）：
// - 网页卡：bot 读了哪一页（标题 + 站点 + 时间），不带正文（正文在模型上下文里，且恒为污染）；
// - 动作确认状态卡：一个 `desktop__*` 动作的确认进度，6 态；卡上不放批准按钮；
// - 文件卡（SIGLA-2254）：列 / 读 / 写了哪个路径（写带大小与是否覆盖），不带文件内容；
// - 终端卡（SIGLA-2255）：命令、cwd、退出码、耗时、由谁放行（电脑 / 手机 / 已信任）与残留进程，复用云电脑终端卡。
//
// 卡头「在 <电脑名> 上」由卡片外壳读 `executionTarget` 统一渲染（SIGLA-2244）。解码在 `desktopCardsOf`（线程读模型），
// 形状不对不出卡、不猜。

/** 确认状态卡的 6 态（§4.3）：等待确认 / 已允许（由哪端）/ 已拒绝 / 超时 / 你不在电脑前 / 已信任自动执行。 */
export const DESKTOP_CONFIRMATION_STATES = [
  "pending",
  "allowed",
  "denied",
  "timeout",
  "user_away",
  "trusted",
] as const;
export type DesktopConfirmationState = (typeof DESKTOP_CONFIRMATION_STATES)[number];

/** 谁批的（`allowed` / `denied` 才有意义；`trusted` = 不用批）。 */
export const DESKTOP_CONFIRMATION_SIDES = ["desktop", "phone"] as const;
export type DesktopConfirmationSide = (typeof DESKTOP_CONFIRMATION_SIDES)[number];

export interface DesktopBrowserCard {
  readonly kind: "desktop.browser";
  readonly url: string;
  readonly title: string;
  readonly tabId: string;
  readonly capturedAt: string;
  readonly executionTarget: ExecutionTarget;
}

export interface DesktopConfirmationCard {
  readonly kind: "desktop.confirmation";
  readonly state: DesktopConfirmationState;
  /** `allowed` / `denied` 时是哪一端批的；`trusted` / `pending` 等为 null。 */
  readonly by: DesktopConfirmationSide | null;
  /** `by: "phone"` 时是哪部审批手机（「已允许（由 <手机名>）」）；旧卡没有这个字段。 */
  readonly byName?: string | null;
  /** 动作类别（tool 名，壳映射成人话）。 */
  readonly action: string;
  readonly executionTarget: ExecutionTarget;
}

/** 文件卡：哪种操作、哪个路径；列表带条数，读带行范围，写带字节数与是否覆盖，复制带云电脑里的路径。不带内容。 */
export interface DesktopFileCard {
  readonly kind: "desktop.file";
  readonly op: "list" | "read" | "write" | "copy";
  readonly path: string;
  readonly count?: number;
  readonly sizeBytes?: number;
  readonly lines?: { readonly from: number; readonly count: number; readonly total: number };
  readonly overwrote?: boolean;
  /** `op: "copy"` 时落到云电脑里的路径（`/workspace/uploads/…`）。 */
  readonly computerPath?: string;
  readonly executionTarget: ExecutionTarget;
}

/** 终端卡：一条命令的结果。`side` = 由谁放行（未信任时电脑 / 手机，已信任 = trusted）；不带输出正文。 */
export interface DesktopCommandCard {
  readonly kind: "desktop.command";
  readonly command: string;
  readonly cwd: string;
  /** `exited` = 跑完了（含非零退出码）；`timeout` = 到时限被整组回收；`stopped` = 用户停止 / 关开关。 */
  readonly status: "exited" | "timeout" | "stopped";
  readonly exitCode: number | null;
  readonly durationMs: number;
  /** 生效的时限（秒）：超时卡上写「timed out after Xs」。 */
  readonly timeoutSec: number;
  /** 输出被截断（执行器 4 MiB 或回模型头尾）。 */
  readonly truncated?: boolean;
  /** 结束后扫到并杀掉的残留进程数（> 0 才带）。 */
  readonly leftoverProcesses?: number;
  readonly side: "desktop" | "phone" | "trusted";
  /** `side: "phone"` 时是哪部审批手机（「Allowed on <手机名>」）；旧卡没有这个字段。 */
  readonly byName?: string | null;
  readonly executionTarget: ExecutionTarget;
}

/**
 * 后台命令卡（SIGLA-2256，ADR-0277 §8）：启动时落在 tool 结果里，只带不变的那部分；运行中 / 已结束 / 已停止、时长与退出码由壳按
 * `commandId` 读 DO 镜像（`GET /desktop-nodes` 的 `commands`）。卡上只给「停止」。
 */
export interface DesktopBackgroundCard {
  readonly kind: "desktop.background";
  readonly commandId: string;
  readonly command: string;
  readonly cwd: string;
  readonly startedAt: string;
  readonly side: "desktop" | "phone" | "trusted";
  readonly executionTarget: ExecutionTarget;
}

export type DesktopCard =
  | DesktopBrowserCard
  | DesktopConfirmationCard
  | DesktopFileCard
  | DesktopCommandCard
  | DesktopBackgroundCard;

const CardTargetSchema = ExecutionTargetSchema;

export const DesktopBrowserCardSchema = z.strictObject({
  kind: z.literal("desktop.browser"),
  url: z.string().min(1).max(2_048),
  title: z.string().max(300),
  tabId: z.string().min(1).max(128),
  capturedAt: z.string().min(1).max(64),
  executionTarget: CardTargetSchema,
});

export const DesktopConfirmationCardSchema = z.strictObject({
  kind: z.literal("desktop.confirmation"),
  state: z.enum(DESKTOP_CONFIRMATION_STATES),
  by: z.enum(DESKTOP_CONFIRMATION_SIDES).nullable(),
  byName: z.string().max(200).nullable().optional(),
  action: z.string().min(1).max(128),
  executionTarget: CardTargetSchema,
});

export const DesktopFileCardSchema = z.strictObject({
  kind: z.literal("desktop.file"),
  op: z.enum(["list", "read", "write", "copy"]),
  path: z.string().min(1).max(1_024),
  count: z.int().min(0).optional(),
  sizeBytes: z.int().min(0).optional(),
  lines: z
    .strictObject({ from: z.int().min(1), count: z.int().min(0), total: z.int().min(0) })
    .optional(),
  overwrote: z.boolean().optional(),
  computerPath: z.string().min(1).max(1_024).optional(),
  executionTarget: CardTargetSchema,
});

export const DesktopCommandCardSchema = z.strictObject({
  kind: z.literal("desktop.command"),
  command: z.string().min(1).max(20_000),
  cwd: z.string().min(1).max(1_024),
  status: z.enum(["exited", "timeout", "stopped"]),
  exitCode: z.int().min(0).nullable(),
  durationMs: z.int().min(0),
  timeoutSec: z.int().min(1).max(600),
  truncated: z.boolean().optional(),
  leftoverProcesses: z.int().min(1).optional(),
  side: z.enum(["desktop", "phone", "trusted"]),
  byName: z.string().max(200).nullable().optional(),
  executionTarget: CardTargetSchema,
});

export const DesktopBackgroundCardSchema = z.strictObject({
  kind: z.literal("desktop.background"),
  commandId: z.string().min(1).max(128),
  command: z.string().min(1).max(20_000),
  cwd: z.string().min(1).max(1_024),
  startedAt: z.string().min(1).max(64),
  side: z.enum(["desktop", "phone", "trusted"]),
  executionTarget: CardTargetSchema,
});

export const DesktopCardSchema = z.discriminatedUnion("kind", [
  DesktopBrowserCardSchema,
  DesktopConfirmationCardSchema,
  DesktopFileCardSchema,
  DesktopCommandCardSchema,
  DesktopBackgroundCardSchema,
]);

/** 桌面节点卡的执行端标注：`{ kind: "desktop", nodeId, name }`（云电脑卡恒为 `computer`）。 */
export function desktopExecutionTarget(node: {
  readonly nodeId: string;
  readonly name: string;
}): ExecutionTarget {
  return { kind: "desktop", nodeId: node.nodeId, name: node.name };
}
