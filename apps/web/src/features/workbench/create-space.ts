import {
  layoutIds,
  layoutReceiptSchema,
  layoutSnapshotSchema,
  type LayoutIntent,
  type LayoutNode,
  type LayoutSnapshot,
  type NewWorktree,
} from "@sigo/layout/contract";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { z } from "zod";

import { workbenchProof, type EnvironmentClient } from "../environment/environment-api.ts";
import { layoutQuery, mergeLayoutView, type LayoutView } from "./layout-api.ts";

const deniedCreation = z.object({ error: z.literal("control_denied") });

/** 只有环境在启动前明确拒绝时，才断言 Space 没有创建。 */
export async function spaceCreationFailure(
  error: unknown,
  previouslyUnknown = false,
): Promise<{ message: string; uncertain: boolean }> {
  if (!previouslyUnknown && error instanceof HTTPError && error.response.status === 403) {
    try {
      const body: unknown = await error.response.clone().json();
      if (deniedCreation.safeParse(body).success)
        return {
          message: "Space was not created: this computer does not allow creating terminals.",
          uncertain: false,
        };
    } catch {
      // Cannot confirm pre-launch rejection if the response body is unreadable.
    }
  }
  return {
    message: "Could not confirm whether the Space was created. Check the sidebar first.",
    uncertain: true,
  };
}

// 一步新建 Space（SIGO-197，MainCards 画板 F2/F3）：侧栏组头 `+` 和 ⌘K「新建 Space」不再先问名字，
// 直接在这台电脑上建 Space、首个标签和一个登录 shell，建好后进入新 Space、焦点交给首个终端。
// 名称留空按首终端当前所在的检出/目录自动命名；启动目录用目标机上焦点终端的实际 cwd，没有时由环境退回主目录。

export interface NewSpaceRequest {
  client: EnvironmentClient;
  environmentId: string;
  coreId: string;
  /** 触发这次手势时保留的 id：超时重试复用同一个 id，环境按 id 去重，不会开出第二个 Space/终端。 */
  id: string;
  /** 目标机上焦点终端的实际 cwd；不在那台 core 上时为空。 */
  cwd: string | undefined;
  /**
   * 新建工作树时的基准检出（仓库投影里的工作树路径，SIGO-199）。给了 `newWorktree` 时必填；
   * 已有检出直接建 Space 时不需要。工作树已建但终端启动失败后重试复用同一个基准和名字。
   */
  worktree?: string;
  /** 先在该仓库新建工作树，再在它的目录里建 Space（SIGO-199）；名字、分支由调用方先校过。 */
  newWorktree?: NewWorktree;
}

/** 同一次手势重试复用同一个 id；成功后调用方清掉，下一次手势换新 id。 */
export function creationIdFor(previous: string | undefined): string {
  return previous ?? crypto.randomUUID();
}

export interface CreatedSpace {
  snapshot: LayoutSnapshot;
  environmentId: string;
  coreId: string;
  spaceId: string;
  /** 首个窗格 id（布局里找得到时），用来把 DOM 焦点交给它的终端。 */
  paneId: string | undefined;
  tabId: string | undefined;
}

/**
 * 一次「＋」的布局 intent：空名称（自动命名）、首个终端跑登录 shell、目录由环境核对。
 * 工作树入口（SIGO-199）建新工作树时把基准检出作为 worktree，环境先建好工作树再在当前目录起 shell。
 */
export function newSpaceIntent(
  id: string,
  cwd: string | undefined,
  { worktree, newWorktree }: { worktree?: string; newWorktree?: NewWorktree } = {},
): Extract<LayoutIntent, { kind: "create-terminal" }> {
  return {
    kind: "create-terminal",
    id,
    placement: { kind: "space", ...(cwd && { folder: cwd }) },
    run: { kind: "shell" },
    worktree: worktree ?? null,
    ...(newWorktree && { newWorktree }),
  };
}

/** 布局里某个 Space 的首个窗格：优先「＋」算出的窗格 id，外部客户端先挂载时退回第一个标签的第一个窗格。 */
export function firstPaneInSpace(
  snapshot: LayoutSnapshot,
  spaceId: string,
  paneId: string,
): { paneId: string | undefined; tabId: string | undefined } {
  const space = snapshot.value?.spaces.find(({ id }) => id === spaceId);
  const tab = space?.tabs.find(({ root }) => containsPane(root, paneId)) ?? space?.tabs[0];
  if (!tab) return { paneId: undefined, tabId: undefined };
  return {
    paneId: containsPane(tab.root, paneId) ? paneId : firstPane(tab.root),
    tabId: tab.id,
  };
}

function containsPane(node: LayoutNode, paneId: string): boolean {
  if (node.id === paneId) return true;
  if (node.type !== "row" && node.type !== "column") return false;
  return (node.children ?? []).some((child) => containsPane(child, paneId));
}

/** 布局里一个 Space 的第一个标签、第一个窗格：工作树入口打开已有 Space 时把焦点交给原来的终端。 */
export function firstPaneOfSpace(
  snapshot: LayoutSnapshot,
  spaceId: string,
): { paneId: string | undefined; tabId: string | undefined } {
  const space = snapshot.value?.spaces.find(({ id }) => id === spaceId);
  const tab = space?.tabs[0];
  if (!tab) return { paneId: undefined, tabId: undefined };
  return { paneId: firstPane(tab.root), tabId: tab.id };
}

function firstPane(node: LayoutNode): string | undefined {
  if (node.type !== "row" && node.type !== "column") return node.id;
  for (const child of node.children ?? []) {
    const found = firstPane(child);
    if (found) return found;
  }
  return undefined;
}

/**
 * 写一次新建终端：同一个 id 重试不会开出第二个终端（环境按 id 去重），CAS 冲突时按最新版本重试。
 * 回执快照写回布局缓存，侧栏和其它端立刻看到。
 */
export async function createSpaceInLayout(
  queryClient: QueryClient,
  { client, environmentId, coreId, id, cwd, worktree, newWorktree }: NewSpaceRequest,
): Promise<CreatedSpace> {
  const queryKey = layoutQuery(client, coreId).queryKey;
  const intent = newSpaceIntent(id, cwd, {
    ...(worktree && { worktree }),
    ...(newWorktree && { newWorktree }),
  });
  const { spaceId, paneId } = layoutIds({ id });
  let version = (await queryClient.ensureQueryData(layoutQuery(client, coreId))).version;
  for (let attempt = 0; attempt < 5; attempt++) {
    const proof = await workbenchProof(client, "layout-edit");
    try {
      const reply = await client.api
        .post("/api/layout/edit", { json: { ...proof, coreId, version, intent } })
        .json();
      const receipt = layoutReceiptSchema.parse(reply);
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<LayoutView>(queryKey, (current) =>
        mergeLayoutView(current, receipt.snapshot),
      );
      void queryClient.invalidateQueries({ queryKey });
      const target = firstPaneInSpace(receipt.snapshot, spaceId, paneId);
      return {
        snapshot: receipt.snapshot,
        environmentId,
        coreId,
        spaceId,
        paneId: target.paneId,
        tabId: target.tabId,
      };
    } catch (error) {
      if (!(error instanceof HTTPError) || error.response.status !== 409) throw error;
      const snapshot = layoutSnapshotSchema.parse(await error.response.json());
      version = snapshot.version;
    }
  }
  throw new Error("Layout kept changing.");
}

/** 侧栏组头 `+` 和 ⌘K 共用：一个在途的新建，失败由调用方提示重试。 */
export function useCreateSpace() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: NewSpaceRequest) => createSpaceInLayout(queryClient, request),
  });
}
