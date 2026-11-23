// 动作确认的路由状态机（规格 `docs/bot/desktop-node.md` §4.2，ADR-0274 §3，SIGLA-2253）：执行器按它决定在哪确认、何时转推手机、
// 谁的结论生效。纯函数：时间由调用方给，副作用以 effect 列表回给调用方执行。
//
// - 屏幕未锁：先弹电脑；20 s 没人点，同时推所有审批手机（没有审批手机就只在电脑上等）；
// - 屏幕已锁（电脑报 `locked`）：直接推手机；没有审批手机回 `user_away`；
// - Routine 来源：直接推手机（§6）；
// - 先到的决定生效，之后的一律忽略；总等待 5 分钟，到期回 `timeout`。
//
// 零运行时依赖：经 `/server` 门进执行器。

/** 电脑上无人点多久后转推手机。 */
export const DESKTOP_CONFIRM_ESCALATE_MS = 20_000;
/** 确认总等待。 */
export const DESKTOP_CONFIRM_WAIT_MS = 5 * 60_000;

export type DesktopConfirmationRouteSide = "desktop" | "phone";
export type DesktopConfirmationRouteOutcome = "allowed" | "denied" | "timeout" | "user_away";

export interface DesktopConfirmationRoute {
  readonly status: "waiting" | "resolved";
  readonly approvers: number;
  readonly startedAt: number;
  readonly expiresAt: number;
  /** 电脑上的确认窗还开着。 */
  readonly desktop: boolean;
  /** 已推过手机（手机的结论只在这之后才认）。 */
  readonly phones: boolean;
  readonly outcome: {
    readonly outcome: DesktopConfirmationRouteOutcome;
    readonly by: DesktopConfirmationRouteSide | null;
  } | null;
}

export type DesktopConfirmationEffect =
  | { readonly type: "show_desktop" }
  | { readonly type: "push_phones" }
  | { readonly type: "close_desktop" }
  | {
      readonly type: "resolve";
      readonly outcome: DesktopConfirmationRouteOutcome;
      readonly by: DesktopConfirmationRouteSide | null;
    };

export type DesktopConfirmationRouteEvent =
  /** 定时器醒来（转推 / 到期）。 */
  | { readonly type: "tick" }
  /** 电脑报屏幕已锁（确认窗没弹出来）。 */
  | { readonly type: "locked" }
  /** 电脑上的窗没给结论就关了（自己到期 / 不可用以外的关闭）。 */
  | { readonly type: "desktop_closed" }
  | {
      readonly type: "decision";
      readonly by: DesktopConfirmationRouteSide;
      readonly decision: "allow" | "deny";
    };

type Step = {
  readonly state: DesktopConfirmationRoute;
  readonly effects: readonly DesktopConfirmationEffect[];
};

export function startDesktopConfirmation(input: {
  readonly approvers: number;
  readonly routine: boolean;
  readonly now: number;
  /** 调用方的截止时刻（DO 的 deadline）：比 5 分钟早就用它。 */
  readonly deadline?: number;
}): Step {
  const state: DesktopConfirmationRoute = {
    status: "waiting",
    approvers: input.approvers,
    startedAt: input.now,
    expiresAt: Math.min(
      input.now + DESKTOP_CONFIRM_WAIT_MS,
      input.deadline ?? Number.POSITIVE_INFINITY,
    ),
    desktop: !input.routine,
    phones: false,
    outcome: null,
  };
  if (!input.routine) return { state, effects: [{ type: "show_desktop" }] };
  return pushOrAway(state);
}

export function desktopConfirmationEvent(
  state: DesktopConfirmationRoute,
  event: DesktopConfirmationRouteEvent,
  now: number,
): Step {
  if (state.status === "resolved") return { state, effects: [] };
  switch (event.type) {
    case "tick":
      if (now >= state.expiresAt) return resolve(state, "timeout", null);
      if (
        state.desktop &&
        !state.phones &&
        state.approvers > 0 &&
        now >= state.startedAt + DESKTOP_CONFIRM_ESCALATE_MS
      )
        return { state: { ...state, phones: true }, effects: [{ type: "push_phones" }] };
      return { state, effects: [] };
    case "locked":
      return state.phones
        ? { state: { ...state, desktop: false }, effects: [] }
        : pushOrAway({ ...state, desktop: false });
    case "desktop_closed": {
      const closed = { ...state, desktop: false };
      return state.phones ? { state: closed, effects: [] } : resolve(closed, "timeout", null);
    }
    case "decision": {
      // 没推过手机时不可能有合法的手机批准（没有 requestId 送出去），不认。
      if (event.by === "phone" && !state.phones) return { state, effects: [] };
      if (event.by === "desktop" && !state.desktop) return { state, effects: [] };
      const outcome = event.decision === "allow" ? "allowed" : "denied";
      // 电脑上的窗是自己关的；手机先到才要替它关。
      const desktop = event.by === "desktop" ? { ...state, desktop: false } : state;
      return resolve(desktop, outcome, event.by);
    }
  }
}

/** 下一次要醒来的时刻（转推 / 到期）；已有结论 → null。 */
export function desktopConfirmationWakeAt(state: DesktopConfirmationRoute): number | null {
  if (state.status === "resolved") return null;
  if (state.desktop && !state.phones && state.approvers > 0)
    return Math.min(state.startedAt + DESKTOP_CONFIRM_ESCALATE_MS, state.expiresAt);
  return state.expiresAt;
}

function pushOrAway(state: DesktopConfirmationRoute): Step {
  if (state.approvers === 0) return resolve(state, "user_away", null);
  return { state: { ...state, phones: true }, effects: [{ type: "push_phones" }] };
}

function resolve(
  state: DesktopConfirmationRoute,
  outcome: DesktopConfirmationRouteOutcome,
  by: DesktopConfirmationRouteSide | null,
): Step {
  const effects: DesktopConfirmationEffect[] = state.desktop ? [{ type: "close_desktop" }] : [];
  effects.push({ type: "resolve", outcome, by });
  return {
    state: { ...state, status: "resolved", desktop: false, outcome: { outcome, by } },
    effects,
  };
}
