import type { TerminalReference } from "@sigo/terminals/contract";
import { useSyncExternalStore } from "react";

import {
  useWindowScene,
  type WindowSceneHandoff,
  type WindowSceneTarget,
  type WindowWorkspaceTarget,
} from "./window-scene.ts";

/**
 * 正在准备的选择（ADR-0025 修订）：入口在点击后的下一帧切换视觉高亮，主区保留旧画面直到新画面提交。
 * `choice` 是用户点的入口（Inbox 是终端，Space/Tab 是工作区），`target` 是解析后的场景目标，可能还没解析出来。
 * 读屏语义（aria-current / aria-pressed / aria-selected）仍随画面提交。
 */
export interface PendingChoice {
  choice: WindowSceneTarget;
  target: WindowSceneTarget | undefined;
}

export function pendingChoice(
  state: ReturnType<WindowSceneHandoff["snapshot"]>,
): PendingChoice | undefined {
  // 本机重画等待（`holding`，≤150 ms）不先切入口：侧栏与主区等重画完同帧切（SIGO-299）。
  if (state.phase !== "opening" || !state.request) return undefined;
  const { intent, target } = state.request;
  const choice = intent.choice ?? target;
  return choice && { choice, target };
}

export function usePendingChoice() {
  const scene = useWindowScene();
  return pendingChoice(useSyncExternalStore(scene.subscribe, scene.snapshot));
}

/** 准备中的工作区：先看解析后的目标，Inbox 还没解析出窗格时为 undefined。 */
function pendingWorkspace(pending: PendingChoice): WindowWorkspaceTarget | undefined {
  if (pending.target?.kind === "workspace") return pending.target;
  if (pending.choice.kind === "workspace") return pending.choice;
  return undefined;
}

/** Inbox 行的视觉选中：有准备中的选择时只看它选的终端。 */
export function inboxRowSelected(
  pending: PendingChoice | undefined,
  reference: TerminalReference,
  current: boolean,
) {
  if (!pending) return current;
  const { choice } = pending;
  return (
    choice.kind === "terminal" &&
    choice.reference.environmentId === reference.environmentId &&
    choice.reference.coreId === reference.coreId &&
    choice.reference.address === reference.address
  );
}

interface SpaceKey {
  environmentId: string;
  coreId: string;
  spaceId: string;
}

function sameSpace(a: SpaceKey, b: SpaceKey) {
  return a.environmentId === b.environmentId && a.coreId === b.coreId && a.spaceId === b.spaceId;
}

/** Space 行的视觉选中：目标工作区已知时跟随它，否则保持已显示的选择。 */
export function spaceRowSelected(
  pending: PendingChoice | undefined,
  space: SpaceKey,
  current: boolean,
) {
  const workspace = pending && pendingWorkspace(pending);
  return workspace ? sameSpace(workspace, space) : current;
}

/** 标签栏的视觉选中：只有同一 Space 内换 Tab 时提前切换；去别的 Space 时这一栏会整体换掉。 */
export function selectedTabFor(
  pending: PendingChoice | undefined,
  space: SpaceKey | undefined,
  selectedTabId: string | undefined,
) {
  const workspace = pending && pendingWorkspace(pending);
  if (!workspace?.tabId || !space || !sameSpace(workspace, space)) return selectedTabId;
  return workspace.tabId;
}
