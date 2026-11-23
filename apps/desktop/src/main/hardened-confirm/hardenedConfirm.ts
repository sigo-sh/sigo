import {
  RELAXING_BUTTONS,
  type AddonEvent,
  type HardenedConfirmAddon,
  type InputRejectReason,
  type PanelButtonId,
  type PanelView,
} from "./addonContract";

/**
 * 加固确认窗的 JS 侧（ADR-0275，规格 §4.3 / §4.5 / §4.6）：排队、换屏、出结论。
 *
 * 🔒 放行结论只在这里产生，且只认 addon 报 `verified: true` 的放宽点击——七条防线在 addon 里判，
 * 这里不再信任任何其他来源。渲染层 / 托盘只能经 `requestTrust` 请求弹窗，拿不到结论；
 * 信任打开由 main 的 `onTrustGranted` 落地。收紧方向（拒绝 / Esc / 关窗 / 超时 / 停止）任何来源都接受。
 */

export type ActionCategory = "browser" | "files" | "command";

export type ActionFieldKind = "url" | "element" | "text" | "path" | "content" | "command" | "cwd";

/** 结构化动作（两端同一份，规格 §4.3）。精确参数由执行器给出，这里只负责展示。 */
export type ActionContent = {
  readonly botName: string;
  /** 用户原话摘要。 */
  readonly userIntent: string;
  readonly category: ActionCategory;
  readonly fields: readonly { readonly kind: ActionFieldKind; readonly value: string }[];
  /** 本次对话读过外部内容 ⇒ 显示污染提示（规格 §4.3「恒在」：由调用方按会话状态给）。 */
  readonly tainted: boolean;
  /** 后台命令（ADR-0277 §5）：多一行「后台运行，最长 6 小时」。 */
  readonly background: boolean;
};

export type TrustOrigin = "renderer" | "tray";

/** 一屏要显示什么；`trust_step` = 动作确认里点了「信任这台电脑」后的第二步。 */
export type ConfirmScreen =
  | { readonly kind: "action"; readonly action: ActionContent; readonly expiresAt: number }
  | { readonly kind: "trust_step"; readonly action: ActionContent; readonly expiresAt: number }
  | { readonly kind: "trust" }
  | {
      readonly kind: "add_approver";
      readonly deviceName: string;
      readonly expiresAt: number;
    };

export type ActionVerdict =
  | "allowed_once"
  | "allowed_and_trusted"
  | "denied"
  | "expired"
  /** 其他端（手机）先决定了。 */
  | "cancelled"
  /** 托盘停止 / 关开关（回 `desktop_stopped`）。 */
  | "stopped"
  /** addon 不可用：fail-closed。 */
  | "unavailable";

export type AddApproverVerdict =
  | "added"
  | "denied"
  /** 二维码 2 分钟过期（规格 §4.4），确认窗跟它同一期限。 */
  | "expired"
  | "cancelled"
  | "stopped"
  | "unavailable";

export type RejectedPanel = "action" | "trust" | "add_approver";

export interface HardenedConfirm {
  confirmAction(input: {
    requestId: string;
    action: ActionContent;
    expiresAt: number;
  }): Promise<ActionVerdict>;
  confirmAddApprover(input: {
    requestId: string;
    deviceName: string;
    expiresAt: number;
  }): Promise<AddApproverVerdict>;
  /** 渲染层 / 托盘只能请求：弹窗，结论不回给请求方。 */
  requestTrust(origin: TrustOrigin): void;
  /** 其他端先决定：关掉这一个。 */
  cancel(requestId: string): void;
  /** 托盘停止 / 关开关：排队中与显示中的一律 stopped。 */
  stopAll(): void;
}

type Pending = {
  readonly requestId: string;
  /** 每个请求独有的序号：同 requestId 重复入队也算不同内容（防线 7 的重新计时不能被绕过）。 */
  serial: number;
  screen: ConfirmScreen;
  /** 每次换屏加一，进 contentKey：addon 据此重新计时，旧屏上的点击作废。 */
  step: number;
  readonly onPress: (button: PanelButtonId) => void;
  /** 收紧方向的终态（拒绝 / 超时 / 取消 / 停止）。 */
  readonly settle: (outcome: "denied" | "expired" | "cancelled" | "stopped") => void;
  timer?: ReturnType<typeof setTimeout>;
};

function panelOf(screen: ConfirmScreen): RejectedPanel {
  if (screen.kind === "add_approver") return "add_approver";
  return screen.kind === "action" ? "action" : "trust";
}

export function createHardenedConfirm({
  addon,
  subscribe,
  render,
  onTrustGranted,
  onInputRejected,
  now,
}: {
  addon: HardenedConfirmAddon | null;
  subscribe: (handler: (event: AddonEvent) => void) => void;
  render: (screen: ConfirmScreen) => Omit<PanelView, "contentKey" | "queueLabel">;
  onTrustGranted: (origin: TrustOrigin | "action") => void;
  onInputRejected: (signal: { panel: RejectedPanel; reason: InputRejectReason }) => void;
  now: () => number;
}): HardenedConfirm {
  const queue: Pending[] = [];
  let shownView: PanelView | null = null;

  let nextSerial = 0;
  const contentKeyOf = (item: Pending) => `${item.serial}#${item.step}`;

  function show() {
    const head = queue[0];
    if (!addon) return;
    if (!head) {
      shownView = null;
      addon.close();
      return;
    }
    shownView = {
      ...render(head.screen),
      contentKey: contentKeyOf(head),
      queueLabel: queue.length > 1 ? `1/${queue.length}` : null,
    };
    addon.present(shownView);
  }

  function remove(item: Pending) {
    const index = queue.indexOf(item);
    if (index === -1) return;
    clearTimeout(item.timer);
    queue.splice(index, 1);
    show();
  }

  function enqueue(item: Pending, expiresAt?: number) {
    item.serial = ++nextSerial;
    if (expiresAt !== undefined)
      item.timer = setTimeout(() => item.settle("expired"), Math.max(0, expiresAt - now()));
    queue.push(item);
    show();
  }

  function switchScreen(item: Pending, screen: ConfirmScreen) {
    item.screen = screen;
    item.step += 1;
    show();
  }

  subscribe((event) => {
    const head = queue[0];
    if (!head || !shownView || event.contentKey !== contentKeyOf(head)) return;
    if (event.type === "dismiss") return head.settle("denied");
    const panel = panelOf(head.screen);
    if (event.type === "rejected") return onInputRejected({ panel, reason: event.reason });
    // 只认当前屏上真有的按钮。
    if (!shownView.buttons.some((button) => button.id === event.button)) return;
    if (event.button === "deny") return head.settle("denied");
    if (!RELAXING_BUTTONS.has(event.button)) return;
    // 🔒 放宽只认 addon 判定过防线的点击；addon 本不该送来未验证的放宽点击，送来了也按拦截记。
    if (!event.verified) return onInputRejected({ panel, reason: "not_hardware" });
    head.onPress(event.button);
  });

  return {
    confirmAction({ requestId, action, expiresAt }) {
      if (!addon) return Promise.resolve("unavailable");
      return new Promise<ActionVerdict>((resolve) => {
        const item: Pending = {
          requestId,
          screen: { kind: "action", action, expiresAt },
          serial: 0,
          step: 0,
          onPress(button) {
            if (item.screen.kind === "action" && button === "allow_once") {
              remove(item);
              resolve("allowed_once");
            } else if (item.screen.kind === "action" && button === "trust") {
              switchScreen(item, { kind: "trust_step", action, expiresAt });
            } else if (item.screen.kind === "trust_step" && button === "confirm_trust") {
              remove(item);
              onTrustGranted("action");
              resolve("allowed_and_trusted");
            }
          },
          settle(outcome) {
            remove(item);
            resolve(outcome);
          },
        };
        enqueue(item, expiresAt);
      });
    },

    confirmAddApprover({ requestId, deviceName, expiresAt }) {
      if (!addon) return Promise.resolve("unavailable");
      return new Promise<AddApproverVerdict>((resolve) => {
        const item: Pending = {
          requestId,
          screen: { kind: "add_approver", deviceName, expiresAt },
          serial: 0,
          step: 0,
          onPress(button) {
            if (button !== "add") return;
            remove(item);
            resolve("added");
          },
          settle(outcome) {
            remove(item);
            resolve(outcome);
          },
        };
        enqueue(item, expiresAt);
      });
    },

    requestTrust(origin) {
      if (!addon || queue.some((item) => item.screen.kind === "trust")) return;
      const item: Pending = {
        // 不进 requestId 名字空间：`cancel(requestId)` 是给动作 / 加手机用的，碰不到它。
        requestId: "",
        screen: { kind: "trust" },
        serial: 0,
        step: 0,
        onPress(button) {
          if (button !== "confirm_trust") return;
          remove(item);
          onTrustGranted(origin);
        },
        settle() {
          remove(item);
        },
      };
      enqueue(item);
    },

    cancel(requestId) {
      if (requestId) queue.find((item) => item.requestId === requestId)?.settle("cancelled");
    },

    stopAll() {
      for (const item of [...queue]) item.settle("stopped");
    },
  };
}
