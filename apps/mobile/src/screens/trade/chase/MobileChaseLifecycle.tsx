// Chase 的原生生命周期 adapter（SIGLA-494 / ADR-0103 决策 4）——**只做映射，不拥有任何状态机**：
// 把「App 前后台」「交易能力」「账号 / 网络身份」三样壳级事实翻译成共享 runner 的 `stopAll()`。
//
// 三条被动停机语义（与 ADR-0103 的表格逐行对应）：
//   1. App 进入 **background** —— 循环停，**不追加撤单写**。RN 在被系统杀死前不保证还能完成
//      签名 + exchange 请求，这与 web 的 `beforeunload` 是同一条约束。
//   2. 失去交易能力（登出 / 断连 / 未授权）—— 循环停；身份都不确定了，更不该再发写请求。
//   3. 切账号 / 切网络 —— 循环停；残留腿属于**旧**身份，本地不再跟踪。
// 三条共同的后果：当前那条 resting ALO 腿留在 HL Open Orders，是普通限价单，可见可撤。
// 回到前台**不自动恢复**——已停会话就是终态，重开要用户重新发起。
//
// 另把 runner 登记给账户切换前置闸（SIGLA-1437）：切换前数本机活跃会话、经用户确认后由切换命令
// 统一 `stopAll()`——第 3 条在切换命令里**先于**身份变化发生，这里的身份观察只剩兜底。
//
// 主动 Terminate（唯一「停止并清理」的意图）不在这里，走 `runner.terminate()`。History 屏原有的
// Chase 管理面已随 SIGLA-827 移除（与 7 tab 设计稿不符）；交易页目前尚无替代入口调用它——
// 缺口见 SIGLA-826 User Story 40，留给后续票补。
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useMasterAddress, useTradingGateKind } from "@sigla/account";
import { useChaseRunner } from "@sigla/perps";
import { formatReject } from "@sigla/trading-kernel/headless";

import { platformRuntime } from "../../../boot/platformRuntime";
import {
  registerChaseRunner,
  type SwitchGuardedChaseRunner,
} from "../../../platform/auth/accountSwitchGuards";
import { notify } from "../../../platform/feedback/feedback";
import { hapticError } from "../../../platform/haptics/haptics";

export interface ChaseLifecycleRunner extends SwitchGuardedChaseRunner {
  get(chaseId: string): { readonly status: "active" | "completed" | "stopped" } | undefined;
  subscribeFailures(
    listener: (notice: { readonly chaseId: string; readonly reason: string }) => void,
  ): () => void;
  subscribeTerminated(listener: (notice: { readonly chaseId: string }) => void): () => void;
}

export function MobileChaseLifecycle() {
  useChaseLifecycle(useChaseRunner());
  return null;
}

/**
 * 三条被动停机语义的共用映射；现货那份 adapter 在 `MobileSpotChaseLifecycle`（单独一文件——
 * 它要 import `@sigla/spot`，而本文件刻意只依赖 perps，好让 lifecycle 单测不必背整个现货 barrel）。
 */
export function useChaseLifecycle(runner: ChaseLifecycleRunner | null): void {
  // 门只给 kind（ADR-0108 决策 3）：可提交 ⇔ Ready。本 adapter 不是写入口，只观察「还能不能写」。
  const canTrade = useTradingGateKind() === "Ready";
  const masterAddress = useMasterAddress();

  useRegisterForAccountSwitch(runner);
  useStopChaseOnBackground(runner);
  useStopChaseOnTradingLoss(runner, canTrade);
  useStopChaseOnIdentityChange(runner, masterAddress);
  useChaseFailureToast(runner);
  useChaseTerminatedToast(runner);
}

/** 账户切换前置闸要数本机活跃会话、确认后统一停机；runner 随签名身份重建时换登记。 */
function useRegisterForAccountSwitch(runner: ChaseLifecycleRunner | null): void {
  useEffect(() => (runner ? registerChaseRunner(runner) : undefined), [runner]);
}

/**
 * 外部系统（RN AppState）订阅：只在真进后台时停，回前台什么也不做。
 *
 * ⚠️ **只认 `background`，不认 `inactive`**：iOS 把 `inactive` 撒得很宽——下拉控制中心 / 通知中心、
 * 来电横幅、App 切换器预览、Face ID 或权限系统弹窗都会短暂进 `inactive`，而这些时刻 JS 仍在跑，
 * 循环完全能继续。按 `!== "active"` 停会让「下拉一下控制中心再收起」就把所有会话打成 stopped、
 * 且不自动恢复，把那条 resting ALO 腿悄悄变成无人跟踪的挂单——这正是本 adapter 要避免的后果。
 * 真离开前台时 iOS 必然在 `inactive` 之后再发 `background`，所以只认 `background` 不漏事件。
 *
 * （票面 AC 的措辞是「inactive/background」；此处按 iOS 的实际语义收窄到 background，
 * 偏差已随交付报告说明。）
 */
function useStopChaseOnBackground(runner: ChaseLifecycleRunner | null): void {
  useEffect(() => {
    if (!runner) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") runner.stopAll();
    });
    return () => subscription.remove();
  }, [runner]);
}

/**
 * ⚠️ react-doctor 的 `no-event-handler` 会点它「用 effect 假装事件处理器」——**这里是误报**：
 * 「失去交易能力」没有对应的事件处理器可挂。gateKind 由 account context 依据钱包 / 授权 / 网络
 * 状态自己翻转，本组件是纯观察者（连按钮都没有）。这正属决策树里「同步外部系统状态变化」那一支。
 * web 的 `ChaseBrowserLifecycle` 用的是逐字相同的形状。
 */
function useStopChaseOnTradingLoss(runner: ChaseLifecycleRunner | null, canTrade: boolean): void {
  useEffect(() => {
    if (!canTrade) runner?.stopAll();
  }, [canTrade, runner]);
}

/**
 * 身份 = 账号 × 网络；任一变化都换一条身份，旧身份的会话必须停。
 * 首挂载不停——没有「上一个身份」，无脑 stopAll 只是噪音，还会掩盖这条语义真正的触发源。
 *
 * ⚠️ 身份串**在 effect 里拼**、且刻意不给依赖数组：`networkConfig` 是模块级可变单例，不是 React
 * 状态，在 render 期读它既违反 Rules of React 的纯度（读可变全局），又会被 React Compiler 按
 * 「全局稳定」记忆化——实测正是这样把切网络静默吃掉的。放进 effect 每次提交后重读，比较是纯字符串
 * 比较，代价可忽略。
 *
 * 🔴 **覆盖面要说清**：账号那半是反应式的（`useMasterAddress` 变了必然重渲染 → effect 必跑）；
 * 网络那半不是——effect 只在本组件重渲染时才跑，而切网络本身不触发任何渲染。mobile 今天在
 * bootstrap 固定 testnet、**没有运行时切网入口**，所以这条对不上真实事件也无害；等切网 UI 落地时
 * 必须给它一个真正的反应式网络信号（或让 runner 按 network 重建），不能指望这个 effect。
 * （web 不吃这一条：ADR-0019 让切网走整页重载。）
 */
function useStopChaseOnIdentityChange(
  runner: ChaseLifecycleRunner | null,
  masterAddress: string | undefined,
): void {
  const previousKey = useRef<string | null>(null);
  useEffect(() => {
    const key = `${masterAddress ?? ""}@${platformRuntime.network.getCurrentNetwork()}`;
    if (previousKey.current === null || previousKey.current === key) {
      previousKey.current = key;
      return;
    }
    previousKey.current = key;
    runner?.stopAll();
  });
}

/**
 * runner 的失败播报接到交易屏统一写反馈；文案清洗与其它拒单同一条路径。
 *
 * ⚠️ `runner.get()` 守卫不可省（与 web `ChaseBrowserLifecycle` 同一条）：**启动期**失败没有 session
 * （`failStartup` 删掉 startup 且从不建 session），而它已经由发起方自己报过一次
 * （下单走 `useMobileOrderSubmitFeedback`、平仓走 `useMobileChaseSubmission`）。不守就会重复播报，
 * 且把 runner 内部那几句开发者英文（`Chase startup stopped because trading is unavailable` 等）
 * 原样推给 17 个 locale 的用户。只有**已存在的会话**被中断才由本处播报。
 */
function useChaseFailureToast(runner: ChaseLifecycleRunner | null): void {
  const { i18n } = useLingui();
  useEffect(
    () =>
      runner?.subscribeFailures(({ chaseId, reason }) => {
        if (!runner.get(chaseId)) return;
        notify(formatReject(reason, i18n), "error");
        // 「已存在的会话被中断」——是用户自己发起的追价的终局，不是被动推送，故给触觉；
        // 用 interrupted 档（iOS Warning）而非 rejected：单子没被拒，是会话停了（SIGLA-641）。
        hapticError("interrupted");
      }),
    [runner, i18n],
  );
}

/**
 * 腿被外部（其它客户端 / Open Orders 手动撤改）终止时的播报——不是本实例用户自己发起的动作，
 * 按触觉三铁律「WS 推送 / 他人操作结果一律零触觉」不接 haptic，只给 toast。
 */
function useChaseTerminatedToast(runner: ChaseLifecycleRunner | null): void {
  const { i18n } = useLingui();
  // 与手动 Terminate 成功同一句文案（`useMobileCancelFeedback.terminateChase`），复用同一条译文。
  useEffect(
    () => runner?.subscribeTerminated(() => notify(i18n._(msg`Chase order terminated`), "success")),
    [runner, i18n],
  );
}
