// 壳级反馈通道门面（SIGLA-623）——取代自建 TradeToastProvider / toastContext，内部由 sonner-native 实现。
//
// 契约：`notify(message, severity?, options?)`，`severity` 可选 ⇒ 存量调用点零语义改动迁移、逐个补。
//
// 🔒 defer-until-idle（G4 归因：SIGLA-623 AC-0 实测，toast 并非被 sheet 遮挡，而是可见但会在
// sheet 存活期间耗尽生命周期）——有 sheet 开着时先把反馈暂存，等全部 sheet 真正退出（收到原生
// 关闭完成）才发布。sheet 状态经 `connectFeedbackSheetGate` 注入（由 `ui` 的 `Sheet` 门在模块
// 求值时接上），业务调用点不再编排呈现时序。
// 🔒 本文件不 import `ui`：ui 的 `Sheet` 门 / useCopy 反向依赖本门面，入口一引即成 ui ↔ feedback 环
// （ADR-0185 决策 2 收口到单一入口后暴露，SIGLA-1590）——依赖方向固定为 ui → feedback，sheet 信号走注入。
//
// 🔒 toast 的渲染件同理注入（SIGLA-1692）：`FeedbackToastBody` 经 `ui` 的 `Icon` 单门画图标，由唯一的 Toaster
// 挂载点 `FeedbackToaster` 在模块求值时经 `connectFeedbackToastBody` 接上——本文件不 import 它，环不复现。
//
// 例外由调用方显式声明（SIGLA-917）：操作完 sheet 仍开着的场景（分享卡存图）传
// `whileSheetOpen: "show"` 立即发布——toast 走 FullWindowOverlay 盖在 sheet 上（SIGLA-623 已实测）。
// sheet 会不会马上关只有调用方知道，store 推断不了，所以不做自动判断；默认 `"defer"`。
import type { ReactElement } from "react";
import { toast } from "sonner-native";

import { toastDurationForMessage } from "./feedbackDuration";

export type FeedbackSeverity = "success" | "error" | "warning" | "info";
export interface NotifyOptions {
  /** 有 sheet 开着时：`"defer"`（默认）等 sheet 全部退出再发布；`"show"` 立即发布、盖在 sheet 上。 */
  readonly whileSheetOpen?: "defer" | "show";
}
export type NotifyToast = (
  message: string,
  severity?: FeedbackSeverity,
  options?: NotifyOptions,
) => void;

interface DeferredFeedback {
  readonly message: string;
  readonly severity: FeedbackSeverity;
}

/** 通道判「有没有 sheet 挡着」所需的两路信号（形状同 `ui` 的 `isSheetOpen` / `subscribeSheetIdle`）。 */
export interface FeedbackSheetGate {
  readonly isSheetOpen: () => boolean;
  readonly subscribeSheetIdle: (listener: () => void) => () => void;
}

// 未接上 = 不存在 sheet 宿主 ⇒ 没有 sheet 可挡，一律立即发布。
let sheetGate: FeedbackSheetGate = {
  isSheetOpen: () => false,
  subscribeSheetIdle: () => () => undefined,
};

const deferredFeedback: DeferredFeedback[] = [];
let unsubscribeSheetIdle: (() => void) | null = null;

/**
 * 由 sheet 门接上 sheet 信号（`ui/infra/sheet/Sheet.tsx` 模块求值时调用）。
 * 重复接线（dev 下 Fast Refresh 重跑该模块）时把 idle 订阅换到新闸门上，免得暂存的反馈挂在旧 store 上永不发布。
 */
export function connectFeedbackSheetGate(gate: FeedbackSheetGate): void {
  sheetGate = gate;
  if (unsubscribeSheetIdle === null) return;
  unsubscribeSheetIdle();
  unsubscribeSheetIdle = null;
  if (deferredFeedback.length > 0) ensureSheetIdleSubscription();
}
/** toast 主体的渲染件（形状同 `FeedbackToastBody`），由 Toaster 挂载点注入。 */
export type FeedbackToastRenderer = (message: string, severity: FeedbackSeverity) => ReactElement;

// 未接上（冷启时 Toaster 模块尚未求值）期间的反馈先排队，接上即按序发布——不丢、不改调用点时序。
let renderToastBody: FeedbackToastRenderer | null = null;
const awaitingRenderer: DeferredFeedback[] = [];

/** 由 `FeedbackToaster` 模块求值时接上 toast 主体渲染件，并发布接上前排队的反馈。 */
export function connectFeedbackToastBody(render: FeedbackToastRenderer): void {
  renderToastBody = render;
  const batch = awaitingRenderer.splice(0, awaitingRenderer.length);
  for (const item of batch) publishToast(item.message, item.severity);
}

// 账户切换中（身份未定）：此刻到来的反馈都出自旧账户（成交 / 被停 Chase 的迟到回报），一律丢弃。
let feedbackSuppressed = false;

function publishToast(message: string, severity: FeedbackSeverity): void {
  if (renderToastBody === null) {
    awaitingRenderer.push({ message, severity });
    return;
  }
  toast.custom(renderToastBody(message, severity), {
    duration: toastDurationForMessage(message),
  });
}

function ensureSheetIdleSubscription(): void {
  if (unsubscribeSheetIdle !== null) return;
  unsubscribeSheetIdle = sheetGate.subscribeSheetIdle(() => {
    const batch = deferredFeedback.splice(0, deferredFeedback.length);
    for (const item of batch) publishToast(item.message, item.severity);
  });
}

export function notify(
  message: string,
  severity: FeedbackSeverity = "info",
  options: NotifyOptions = {},
): void {
  if (feedbackSuppressed) return;
  if (options.whileSheetOpen !== "show" && sheetGate.isSheetOpen()) {
    ensureSheetIdleSubscription();
    deferredFeedback.push({ message, severity });
  } else {
    publishToast(message, severity);
  }
}

/**
 * 丢掉全部反馈：排队等 sheet 退场的、已在屏上的都不再出现（账户切换时调用——它们说的是旧账户，
 * 落到新账户界面就是张冠李戴，SIGLA-1437）。
 */
export function discardFeedback(): void {
  deferredFeedback.splice(0, deferredFeedback.length);
  awaitingRenderer.splice(0, awaitingRenderer.length);
  toast.dismiss();
}

/** 账户切换期间压住反馈通道（切换命令进入「切换中」时开、回到 idle 时关）。 */
export function setFeedbackSuppressed(suppressed: boolean): void {
  feedbackSuppressed = suppressed;
}
