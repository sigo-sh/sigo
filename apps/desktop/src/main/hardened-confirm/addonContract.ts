/**
 * 加固确认窗原生 addon 与 main JS 之间的契约（ADR-0275 §2–§3，规格 §4.6）。
 *
 * addon（`native/hardened-confirm/addon.mm`）只负责画窗与判定一次点击是不是真人鼠标点的；
 * 「放不放行」的结论由 main 的 JS 核心（`hardenedConfirm.ts`）按这里的事件得出。两边只交换 JSON 字符串，
 * 形状以本文件为准。
 */

/** 收紧类按钮任何来源都接受；放宽类只认 addon 判定过七条防线的点击。 */
export type PanelButtonId = "deny" | "allow_once" | "trust" | "confirm_trust" | "add";

export const RELAXING_BUTTONS: ReadonlySet<PanelButtonId> = new Set([
  "allow_once",
  "trust",
  "confirm_trust",
  "add",
]);

export type PanelButton = {
  readonly id: PanelButtonId;
  readonly title: string;
  /** 视觉强调（不是默认按钮：放宽类没有键盘路径）。 */
  readonly primary?: boolean;
  /** 放在按钮行最左（稿：第三个选项「信任这台电脑」按 HIG 与「允许一次」拉开距离）；其余靠右。 */
  readonly leading?: boolean;
};

export type PanelSection = {
  /** 小标题；null = 无标题的正文段。 */
  readonly label: string | null;
  readonly text: string;
  readonly monospace?: boolean;
  /** 恒在的污染提示等。 */
  readonly warning?: boolean;
  /** 进参数分组框（带边框）；相邻的 boxed 段画在同一个框里。 */
  readonly boxed?: boolean;
  /** 行首图标：`timer` = 后台命令那一行，`warning` = 污染 / 残余风险提示。 */
  readonly icon?: "timer" | "warning";
};

/** main 渲染好的一屏内容，文案已本地化。 */
export type PanelView = {
  /** 变了 = 内容切换，addon 重新计时 1 s（防线 7）；不变只刷新排队计数与倒计时。 */
  readonly contentKey: string;
  readonly title: string;
  /** 「1/N」；只有一个请求时 null。 */
  readonly queueLabel: string | null;
  /** 倒计时：addon 每秒把模板里的 `{time}` 换成 m:ss。 */
  readonly countdown: { readonly expiresAtMs: number; readonly template: string } | null;
  readonly sections: readonly PanelSection[];
  readonly buttons: readonly PanelButton[];
  /** 拒掉一次非硬件点击后，按钮下方显示的一行。 */
  readonly rejectedHint: string;
  /** 底部常驻一句（读屏 / 远程控制请用手机批准）。 */
  readonly footer: string;
};

/** 拒掉一次点击的原因：addon 侧七条防线各对一条。 */
export type InputRejectReason =
  | "accessibility_press"
  | "no_event"
  | "not_hardware"
  | "too_early"
  | "covered"
  | "not_visible"
  | "no_recent_move"
  | "press_mismatch";

export type AddonEvent =
  /** `verified` 只有放宽按钮过了全部防线才为 true；收紧按钮恒 false 也照收。 */
  | {
      readonly type: "press";
      readonly contentKey: string;
      readonly button: PanelButtonId;
      readonly verified: boolean;
    }
  | {
      readonly type: "rejected";
      readonly contentKey: string;
      readonly button: PanelButtonId;
      readonly reason: InputRejectReason;
    }
  /** Esc / 关窗 = 拒绝。 */
  | { readonly type: "dismiss"; readonly contentKey: string };

export interface HardenedConfirmAddon {
  /** 弹出或替换内容。 */
  present(view: PanelView): void;
  close(): void;
}

const BUTTONS: ReadonlySet<string> = new Set<PanelButtonId>(["deny", ...RELAXING_BUTTONS]);

const REJECT_REASONS: ReadonlySet<string> = new Set<InputRejectReason>([
  "accessibility_press",
  "no_event",
  "not_hardware",
  "too_early",
  "covered",
  "not_visible",
  "no_recent_move",
  "press_mismatch",
]);

/** addon 送来的 JSON 按契约收窄；形状不对的整条丢弃（不会因此放行，最多少记一次拦截）。 */
export function parseAddonEvent(json: string): AddonEvent | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const event = raw as Record<string, unknown>;
  if (typeof event["contentKey"] !== "string") return null;
  const contentKey = event["contentKey"];
  if (event["type"] === "dismiss") return { type: "dismiss", contentKey };
  const button = event["button"];
  if (typeof button !== "string" || !BUTTONS.has(button)) return null;
  if (event["type"] === "press")
    return {
      type: "press",
      contentKey,
      button: button as PanelButtonId,
      verified: event["verified"] === true,
    };
  const reason = event["reason"];
  if (event["type"] === "rejected" && typeof reason === "string" && REJECT_REASONS.has(reason))
    return {
      type: "rejected",
      contentKey,
      button: button as PanelButtonId,
      reason: reason as InputRejectReason,
    };
  return null;
}
