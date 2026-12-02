import type { LayoutDocument, LayoutNode } from "@sigo/layout/contract";
import { useLayoutEffect } from "react";

import { remoteMountKey, remoteMountPolicy } from "./local-vt/remote-mounts.ts";
import { paneTerminals } from "./tab-status.ts";

// 远程电脑走本地呈现时的工作台接入（ADR-0028「挂载策略」，SIGO-293）：当前 Space 告诉挂载策略（这些终端全挂），
// 切到还没有第一屏的远程终端时等它——主区保留旧画面，第一屏完整画面到了才当帧切换（全系统唯一的等待）。

type Space = LayoutDocument["spaces"][number];

/** 主区当前 Space 的终端交给这台远程电脑的挂载策略；离开或关掉时撤回。 */
export function useRemoteSpaceMounts(
  enabled: boolean,
  environmentId: string,
  coreId: string,
  space: Space | undefined,
): void {
  const keys = enabled && space ? spaceKeys(coreId, space) : "";
  useLayoutEffect(() => {
    if (!enabled) return;
    const policy = remoteMountPolicy(environmentId);
    policy.setSpace(new Set(keys ? keys.split("\n") : []), coreId);
    return () => policy.setSpace(new Set(), coreId);
  }, [enabled, environmentId, coreId, keys]);
}

/** Space 里全部终端的策略键（换行连成一个字符串，作为 effect 依赖不随渲染变）。 */
function spaceKeys(coreId: string, space: Space): string {
  const keys = new Set<string>();
  for (const { root } of space.tabs)
    for (const address of paneTerminals(root)) keys.add(remoteMountKey(coreId, address));
  return [...keys].join("\n");
}

let waiting: AbortController | undefined;

/**
 * 切到 `root` 这个标签前要不要等：标签里的远程终端第一屏都已在本地时返回 false（当帧切换）；否则先挂上它们，
 * 第一屏全部到了再调 `present`（这时已就绪，同步切过去），返回 true。再次点击会取消上一次等待。
 */
export function awaitRemoteTab(
  environmentId: string,
  coreId: string,
  root: LayoutNode | undefined,
  present: () => void,
): boolean {
  waiting?.abort();
  waiting = undefined;
  if (!root) return false;
  const policy = remoteMountPolicy(environmentId);
  const keys = [...new Set(paneTerminals(root))].map((address) => remoteMountKey(coreId, address));
  if (keys.every((key) => policy.isReady(key))) {
    // 已就绪也算看了它们（最近访问的先后）。
    for (const key of keys) policy.visit(key);
    return false;
  }
  const controller = new AbortController();
  waiting = controller;
  // 等不到（终端已结束、电脑断开）时不把人卡在旧画面上：到时限照常切过去，窗格按自己的状态显示。
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(true), REMOTE_FIRST_SCREEN_WAIT_MS);
  });
  void Promise.race([policy.whenReady(keys, controller.signal), expired]).then((ready) => {
    clearTimeout(timer);
    if (waiting !== controller || controller.signal.aborted) return;
    waiting = undefined;
    if (ready) present();
  });
  return true;
}

/** 等第一屏的时限。 */
const REMOTE_FIRST_SCREEN_WAIT_MS = 5000;
