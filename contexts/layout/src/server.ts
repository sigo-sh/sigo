import { CoreIdentityChangedError, isWriteOutcomeUnknown } from "@sigo/environment/server";
import { HERDR_SEEN_LABEL } from "@sigo/terminals/contract";

import {
  layoutIds,
  layoutSnapshotSchema,
  layoutVersionSchema,
  type LayoutDocument,
  type LayoutEdit,
  type LayoutIntent,
  type LayoutNode,
  type LayoutSnapshot,
  type NewWorktree,
} from "./contract.ts";

const DOCUMENT = "herdr-app";

export interface CoreDocuments {
  read(name: string): Promise<unknown>;
  write(
    name: string,
    version: number,
    value: LayoutDocument,
  ): Promise<{ kind: "result"; value: unknown } | { kind: "conflict" }>;
  /**
   * 文档变化通知：订阅和 core 补发快照时先给一次，之后每次写入再给一次；不带内容。
   * 没有这一项的环境（旧版 Companion）不支持推送，调用方退回轮询。
   */
  watch?(name: string, signal: AbortSignal): AsyncGenerator<void>;
}

export type EditResult =
  | { kind: "conflict"; snapshot: LayoutSnapshot }
  | { kind: "settled"; snapshot: LayoutSnapshot; obsolete: boolean; createdPaneId?: string };

export async function readLayout(documents: CoreDocuments): Promise<LayoutSnapshot> {
  return layoutSnapshotSchema.parse(await documents.read(DOCUMENT));
}

/** 断线后重连的间隔：先快后慢，最多 5 秒一次。 */
const WATCH_RETRY_MIN_MS = 250;
const WATCH_RETRY_MAX_MS = 5000;

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * 布局推送：先读当前快照，之后 core 的文档通知一到就重读并给出新快照。
 * 版本没变（重复通知、自己写入后的回执）不重复给；断线或重连时按最新文档补读，
 * 重连前发生过变化也能补上。环境不支持文档通知时什么都不给，调用方退回轮询。
 */
export async function* watchLayout(
  documents: CoreDocuments,
  signal: AbortSignal,
): AsyncGenerator<LayoutSnapshot> {
  if (!documents.watch) return;
  let last = -1;
  let delay = WATCH_RETRY_MIN_MS;
  while (!signal.aborted) {
    try {
      // 每次订阅（包括重连）core 都会先给一次通知，正好用来补读断开期间的变化。
      for await (const _ of documents.watch(DOCUMENT, signal)) {
        const snapshot = await readLayout(documents);
        delay = WATCH_RETRY_MIN_MS;
        if (snapshot.version === last) continue;
        last = snapshot.version;
        yield snapshot;
      }
    } catch (error) {
      if (signal.aborted) return;
      // 连上的 core 换了身份：重连到旧 socket 也不会再给出这个 core 的文档，结束生成器让 hub 标 done、
      // 客户端退回查询轮询并按目录换到新 core（SIGO-195 review C5）。
      if (error instanceof CoreIdentityChangedError) return;
    }
    if (signal.aborted) return;
    await waitFor(delay, signal);
    delay = Math.min(delay * 2, WATCH_RETRY_MAX_MS);
  }
}

export async function editLayout(
  documents: CoreDocuments,
  { version, intent }: LayoutEdit,
): Promise<EditResult> {
  const snapshot = await readLayout(documents);
  if (snapshot.version !== version) return { kind: "conflict", snapshot };

  if (intent.kind === "create-terminal")
    throw new TypeError("create-terminal goes through createTerminal.");
  const value = applyIntent(snapshot.value ?? { spaces: [] }, intent);
  if (!value || value === snapshot.value) return { kind: "settled", snapshot, obsolete: !value };
  const result = await documents.write(DOCUMENT, version, value);
  if (result.kind === "conflict")
    return { kind: "conflict", snapshot: await readLayout(documents) };
  return {
    kind: "settled",
    snapshot: { ...layoutVersionSchema.parse(result.value), value },
    obsolete: false,
  };
}

function pane(id: string, terminal: string, title?: string): LayoutNode {
  return { id, type: "block", ...(title && { title }), content: { terminal } };
}

function findPane(
  node: LayoutNode,
  matches: (pane: LayoutNode) => boolean,
): LayoutNode | undefined {
  if (node.type === "block") return matches(node) ? node : undefined;
  if (node.type !== "row" && node.type !== "column") return undefined;
  for (const child of node.children ?? []) {
    const pane = findPane(child, matches);
    if (pane) return pane;
  }
  return undefined;
}

/** 拆分或关闭某个窗格；新窗格放 `terminal`（拆分时必填）。 */
interface PaneEdit {
  kind: "split-pane" | "close-pane";
  id?: string;
  paneId: string;
  direction?: "right" | "down";
  terminal?: string;
  title?: string | undefined;
}

function editPane(node: LayoutNode, intent: PaneEdit): LayoutNode | null | undefined {
  if (node.type === "block" && node.id === intent.paneId) {
    if (intent.kind === "close-pane") return null;
    if (!intent.id || !intent.terminal) return undefined;
    const { paneId, groupId } = layoutIds({ id: intent.id });
    const weight = node.size?.weight;
    return {
      id: groupId,
      type: intent.direction === "down" ? "column" : "row",
      ...(weight !== undefined && { size: { weight } }),
      children: [
        node,
        {
          ...pane(paneId, intent.terminal, intent.title),
          ...(weight !== undefined && { size: { weight } }),
        },
      ],
    };
  }
  if ((node.type !== "row" && node.type !== "column") || !node.children) return undefined;
  for (const [index, child] of node.children.entries()) {
    const updated = editPane(child, intent);
    if (updated === undefined) continue;
    const children = node.children.toSpliced(index, 1, ...(updated ? [updated] : []));
    return children.length ? { ...node, children } : null;
  }
  return undefined;
}

type ResizeSplit = Extract<LayoutIntent, { kind: "resize-split" }>;

/** 改 splitId 那组子节点的权重；节点不在或子节点对不上时返回 undefined（过期）。 */
function resizeSplit(node: LayoutNode, intent: ResizeSplit): LayoutNode | undefined {
  if (node.type !== "row" && node.type !== "column") return undefined;
  const children = node.children ?? [];
  if (node.id === intent.splitId) {
    if (
      children.length !== intent.sizes.length ||
      children.some((child, index) => child.id !== intent.sizes[index]?.id)
    )
      return undefined;
    if (children.every((child, index) => child.size?.weight === intent.sizes[index]?.weight))
      return node;
    return {
      ...node,
      children: children.map((child, index) => ({
        ...child,
        size: { ...child.size, weight: intent.sizes[index]?.weight ?? 1 },
      })),
    };
  }
  for (const [index, child] of children.entries()) {
    const updated = resizeSplit(child, intent);
    if (updated === undefined) continue;
    return updated === child ? node : { ...node, children: children.toSpliced(index, 1, updated) };
  }
  return undefined;
}

function newTab(tabId: string, paneId: string, terminal: string, name?: string, title?: string) {
  return {
    id: tabId,
    ...(name && { name }),
    root: { id: tabId, type: "row", children: [pane(paneId, terminal, title)] },
  };
}

type CreateTerminal = Extract<LayoutIntent, { kind: "create-terminal" }>;
type Space = LayoutDocument["spaces"][number];

/** 新建终端的放置目标还在不在：新 Space 总在；新标签要 Space 在；拆分要 Space、标签和窗格都在。 */
function placementTarget(document: LayoutDocument, { placement }: CreateTerminal) {
  if (placement.kind === "space") return { space: undefined };
  const space = document.spaces.find(({ id }) => id === placement.spaceId);
  if (!space) return undefined;
  if (placement.kind === "tab") return { space };
  const tab = space.tabs.find(({ id }) => id === placement.tabId);
  const pane = tab && findPane(tab.root, ({ id }) => id === placement.paneId);
  if (!pane) return undefined;
  const sourceTerminal = pane.content?.terminal ?? null;
  if (placement.kind === "split-current-directory" && sourceTerminal !== placement.terminal)
    return undefined;
  return { space, sourceTerminal };
}

/** 把已经开好的终端按 placement 放进布局；目标不在时返回 undefined。 */
function placeTerminal(
  document: LayoutDocument,
  intent: CreateTerminal,
  address: string,
  cwd: string | null,
): LayoutDocument | undefined {
  const { placement, name } = intent;
  const { spaceId, tabId, paneId } = layoutIds(intent);
  if (placement.kind === "space")
    return {
      ...document,
      spaces: [
        ...document.spaces,
        {
          id: spaceId,
          // 没有显式名称时保留自动命名：folder 只在首终端位置不可用时兜底（SIGO-197）。
          // 实际启动目录未知时省略，不能写空串冒充主目录（SIGO-200 review L11）。
          ...(placement.name?.trim() && { name: placement.name.trim() }),
          ...(cwd ? { folder: cwd } : {}),
          tabs: [newTab(tabId, paneId, address, undefined, name)],
        },
      ],
    };
  if (placement.kind === "tab") {
    const space = document.spaces.find(({ id }) => id === placement.spaceId);
    if (!space) return undefined;
    const tab = newTab(tabId, paneId, address, name, name);
    return withSpace(document, space, { ...space, tabs: [...space.tabs, tab] });
  }
  if (placement.kind === "split-current-directory" && !placementTarget(document, intent))
    return undefined;
  return applyIntent(document, {
    kind: "split-pane",
    id: intent.id,
    spaceId: placement.spaceId,
    tabId: placement.tabId,
    paneId: placement.paneId,
    direction: placement.direction,
    terminal: address,
    ...(name && { title: name }),
  });
}

function withSpace(
  document: LayoutDocument,
  space: Space,
  next: Space | undefined,
): LayoutDocument {
  return {
    ...document,
    spaces: document.spaces.flatMap((item) => (item === space ? (next ? [next] : []) : [item])),
  };
}

type AppliedIntent =
  | Exclude<LayoutIntent, { kind: "create-terminal" }>
  | (Extract<LayoutIntent, { kind: "split-pane" }> & { title?: string });

/**
 * 按给定顺序重排 Space（SIGO-198）。只重排、不增删：顺序里必须恰好是文档现有的全部 id，
 * 少一个、多一个或重复都按过期处理（返回 undefined，不写）；顺序已经一致时不写。
 */
function reorderSpaces(
  document: LayoutDocument,
  order: readonly string[],
): LayoutDocument | undefined {
  const current = document.spaces.map(({ id }) => id);
  if (order.length !== current.length) return undefined;
  const byId = new Map(document.spaces.map((space) => [space.id, space]));
  if (new Set(order).size !== current.length) return undefined;
  const spaces = order.flatMap((id) => {
    const space = byId.get(id);
    return space ? [space] : [];
  });
  if (spaces.length !== current.length) return undefined;
  if (spaces.every((space, index) => space.id === current[index])) return document;
  return { ...document, spaces };
}

function applyIntent(document: LayoutDocument, intent: AppliedIntent): LayoutDocument | undefined {
  if (intent.kind === "reorder-spaces") return reorderSpaces(document, intent.order);
  const space = document.spaces.find(({ id }) => id === intent.spaceId);
  if (!space) return undefined;
  if (intent.kind === "rename" && intent.tabId === undefined) {
    if (space.name === intent.name) return document;
    return withSpace(document, space, { ...space, name: intent.name });
  }

  const tab = space.tabs.find(({ id }) => id === intent.tabId);
  if (!tab) return undefined;
  // 和关闭最后一个窗格一致：Space 的最后一个标签关掉后，Space 一并去掉。
  if (intent.kind === "close-tab") {
    const tabs = space.tabs.filter((item) => item !== tab);
    return withSpace(document, space, tabs.length ? { ...space, tabs } : undefined);
  }
  if (intent.kind === "rename") {
    if (tab.name === intent.name) return document;
    return withSpace(document, space, {
      ...space,
      tabs: space.tabs.map((item) => (item === tab ? { ...tab, name: intent.name } : item)),
    });
  }
  if (intent.kind === "move-tab") {
    const from = space.tabs.indexOf(tab);
    const to = Math.min(intent.index, space.tabs.length - 1);
    if (from === to) return document;
    return withSpace(document, space, {
      ...space,
      tabs: space.tabs.toSpliced(from, 1).toSpliced(to, 0, tab),
    });
  }
  if (intent.kind === "resize-split") {
    const root = resizeSplit(tab.root, intent);
    if (!root) return undefined;
    if (root === tab.root) return document;
    return withSpace(document, space, {
      ...space,
      tabs: space.tabs.map((item) => (item === tab ? { ...tab, root } : item)),
    });
  }
  if (intent.kind === "split-pane") {
    const { paneId } = layoutIds(intent);
    if (findPane(tab.root, ({ id }) => id === paneId)) return document;
  }
  const root = editPane(tab.root, intent);
  if (root === undefined) return undefined;
  const tabs = space.tabs.flatMap((item) =>
    item === tab ? (root ? [{ ...tab, root }] : []) : [item],
  );
  return withSpace(document, space, tabs.length ? { ...space, tabs } : undefined);
}

/** 新终端写进 core 的共享标签：所属 Space 和标签（与 Herdr App、rodeo 相同的 `herdr.*` 语义）。 */
export const HERDR_SPACE_LABEL = "herdr.space";
export const HERDR_TAB_LABEL = "herdr.tab";
/** Sigo 自己的任务名标签，不参与其他客户端的布局挂载。 */
export const TERMINAL_NAME_LABEL = "sigo.name";

/** 环境一侧开终端的能力：解析工作树、经 core run 开终端、收回终端。 */
export interface TerminalLauncher {
  /**
   * 工作树标识对应的 cwd。`space` 为 undefined 表示新 Space（还没有仓库）：
   * 工作树入口打开一个已有检出但还没有 Space 时，标识是那个检出目录，环境必须核对它仍然存在；
   * 标识不属于该 Space 所在仓库（或 Space 没有仓库却给了标识）时返回 undefined。
   */
  cwd(space: Space | undefined, worktree: string | null): Promise<string | null | undefined>;
  /** 客户端给的新 Space 启动目录（通常是焦点终端的实际 cwd）；不可用时返回 undefined，退回主目录。 */
  folder?(folder: string): Promise<string | undefined>;
  /** 读取同一 core 上源终端的当前目录，可用时供直接拆分继承。 */
  terminalCwd?(address: string): Promise<string | undefined>;
  /** 目标机的用户主目录，用于直接拆分的目录回退。 */
  homeDirectory?(): Promise<string | undefined>;
  /**
   * 在 base（已经由 `cwd` 认过的工作树）所属仓库新建 worktree，返回新工作树的 cwd。
   * 名字、分支不合法，同名目录或分支已存在，或 git 失败时给出原因。
   */
  addWorktree(
    base: string,
    request: NewWorktree,
  ): Promise<{ cwd: string } | { rejected: WorktreeRejection }>;
  /**
   * 起终端，返回地址和实际启动目录（写进 Space 的 folder）。`cwd` 为 null 时由目标 core 决定
   * （`hc machine` 目标用它落到那台机器自己的主目录，SIGO-200）。
   */
  run(request: {
    argv: string[];
    cwd: string | null;
    fallbackCwd?: string | null;
    targetLoginShell?: true;
    labels: Record<string, string>;
  }): Promise<{ address: string; cwd: string | null }>;
  kill(address: string): Promise<void>;
}

/**
 * 新终端的 argv：一律包成用户登录 shell，拿到和用户 shell 一致的 PATH；只开 shell 时不带 `-c`。
 */
export function terminalArgv(shell: string, run: CreateTerminal["run"]): string[] {
  return run.kind === "shell" ? [shell, "-l"] : [shell, "-l", "-c", run.command];
}

/** 新建 worktree 被拒的原因：名字不合法、分支名不合法、目录或分支已存在、git 执行失败。 */
export type WorktreeRejection = "name" | "branch" | "exists" | "failed";

type CreateResult =
  | EditResult
  | { kind: "rejected"; reason: "worktree" | `worktree-${WorktreeRejection}` };

/** 同一个 id 的新建终端已经放进布局：新 Space 已在，或新窗格已在某个标签里。 */
function alreadyPlaced(document: LayoutDocument, intent: CreateTerminal): boolean {
  const { spaceId, paneId } = layoutIds(intent);
  return document.spaces.some(
    ({ id, tabs }) =>
      id === spaceId || tabs.some(({ root }) => findPane(root, ({ id }) => id === paneId)),
  );
}

/** 写布局遇到版本冲突时，按最新文档重新放置的次数上限（含第一次）。 */
const PLACE_ATTEMPTS = 3;

/**
 * 原子的新建终端（ADR-0008）：核对版本和放置目标，解析工作树（要新建 worktree 时先建好），经 core run
 * 开终端，再写布局。写布局遇到版本冲突时重读文档：放置目标还在就按最新文档重新放置，有限次重试；
 * 目标已不在（obsolete）、同一个 id 已被并发的同一次请求放好、重试用完或写布局失败时 kill 刚开的终端，
 * 布局不变。同一个 id 已经放进布局时不再开终端。
 * 已经建好的 worktree 不回收（删除 worktree 不在 ADR-0008 范围内），同一次的重试会复用它。
 */
export async function createTerminal(
  documents: CoreDocuments,
  launcher: TerminalLauncher,
  shell: string,
  { version, intent }: LayoutEdit & { intent: CreateTerminal },
): Promise<CreateResult> {
  const snapshot = await readLayout(documents);
  if (snapshot.version !== version) return { kind: "conflict", snapshot };
  const document = snapshot.value ?? { spaces: [] };
  if (alreadyPlaced(document, intent)) return { kind: "settled", snapshot, obsolete: false };
  const target = placementTarget(document, intent);
  if (!target) return { kind: "settled", snapshot, obsolete: true };
  const { placement } = intent;
  const inherit = placement.kind === "split-current-directory";
  if (inherit && (intent.worktree !== null || intent.newWorktree))
    return { kind: "rejected", reason: "worktree" };
  // 新 Space 可以带启动目录。直接拆分从目标布局找源终端，目录不可用时回到目标机主目录。
  const requested =
    placement.kind === "space" && placement.folder
      ? await launcher.folder?.(placement.folder)
      : inherit && target.sourceTerminal
        ? await launcher.terminalCwd?.(target.sourceTerminal)
        : undefined;
  const splitHome = inherit
    ? await (launcher.homeDirectory ? launcher.homeDirectory() : launcher.cwd(undefined, null))
    : undefined;
  let cwd = inherit
    ? (requested ?? splitHome)
    : (requested ?? (await launcher.cwd(target.space, intent.worktree)));
  if (cwd === undefined) {
    if (inherit) throw new Error("读不到目标机的用户主目录。");
    return { kind: "rejected", reason: "worktree" };
  }
  if (intent.newWorktree) {
    // 新 worktree 只能建在 Space 所在仓库上：没有仓库（worktree 为 null，cwd 是主目录）时拒绝。
    if (intent.worktree === null || cwd === null) return { kind: "rejected", reason: "worktree" };
    const added = await launcher.addWorktree(cwd, intent.newWorktree);
    if ("rejected" in added) return { kind: "rejected", reason: `worktree-${added.rejected}` };
    cwd = added.cwd;
  }

  const { spaceId, tabId } = layoutIds(intent);
  const targetSpaceId = intent.placement.kind === "space" ? spaceId : intent.placement.spaceId;
  const targetTabId =
    placement.kind === "space" || placement.kind === "tab" ? tabId : placement.tabId;
  const started = await launcher.run({
    argv: terminalArgv(shell, intent.run),
    cwd,
    ...(splitHome !== undefined && splitHome !== cwd && { fallbackCwd: splitHome }),
    ...(inherit && intent.run.kind === "shell" && { targetLoginShell: true }),
    labels: {
      // Herdr App / rodeo 认得这两个共享标签：按 herdr.tab 放进对应标签，缺省时在该 Space 新建标签。
      [HERDR_SPACE_LABEL]: targetSpaceId,
      [HERDR_TAB_LABEL]: targetTabId,
      [HERDR_SEEN_LABEL]: "0",
      ...(intent.name && { [TERMINAL_NAME_LABEL]: intent.name }),
    },
  });
  let placed: { result: EditResult; placed: boolean };
  try {
    placed = await placeWithRetry(documents, intent, started.address, started.cwd, snapshot);
  } catch (error) {
    // 写布局（doc.set）已发出但回执丢失时，布局可能已经落盘，不能误杀刚开的终端。
    if (!isWriteOutcomeUnknown(error)) await reclaim(launcher, started.address);
    throw error;
  }
  if (!placed.placed) await reclaim(launcher, started.address);
  return placed.result;
}

/** 把已开好的终端写进布局；版本冲突时按最新文档重新放置。`placed` 为 false 时终端没进布局，由调用方收回。 */
async function placeWithRetry(
  documents: CoreDocuments,
  intent: CreateTerminal,
  address: string,
  cwd: string | null,
  initial: LayoutSnapshot,
): Promise<{ result: EditResult; placed: boolean }> {
  let current = initial;
  for (let attempt = 1; ; attempt++) {
    const value = placeTerminal(current.value ?? { spaces: [] }, intent, address, cwd);
    // 放置目标在冲突期间被删掉了：和一开始就不在一样，按过期处理。
    if (!value)
      return { result: { kind: "settled", snapshot: current, obsolete: true }, placed: false };
    const result = await documents.write(DOCUMENT, current.version, value);
    if (result.kind === "result")
      return {
        result: {
          kind: "settled",
          snapshot: { ...layoutVersionSchema.parse(result.value), value },
          obsolete: false,
        },
        placed: true,
      };
    const latest = await readLayout(documents);
    // 外部客户端（Herdr App、rodeo）按 herdr.* 标签先把同一个终端挂进了共享布局：
    // 它已经在布局里，不能再收回，也不要再追加一份（SIGO-197）。
    if (layoutShowsTerminal(latest.value, address)) {
      const { placement } = intent;
      const tab =
        placement.kind === "split-current-directory"
          ? latest.value?.spaces
              .find(({ id }) => id === placement.spaceId)
              ?.tabs.find(({ id }) => id === placement.tabId)
          : undefined;
      const pane = tab && findPane(tab.root, ({ content }) => content?.terminal === address);
      return {
        result: {
          kind: "settled",
          snapshot: latest,
          obsolete: false,
          ...(pane && { createdPaneId: pane.id }),
        },
        placed: true,
      };
    }
    // 同一个 id 已被并发的同一次请求放好：回复和那次一致，这次开的终端多余。
    if (alreadyPlaced(latest.value ?? { spaces: [] }, intent))
      return { result: { kind: "settled", snapshot: latest, obsolete: false }, placed: false };
    if (attempt >= PLACE_ATTEMPTS)
      return { result: { kind: "conflict", snapshot: latest }, placed: false };
    current = latest;
  }
}

/** 收回没放进布局的终端；收回本身失败不掩盖原来的错误。 */
async function reclaim(launcher: TerminalLauncher, address: string) {
  try {
    await launcher.kill(address);
  } catch {
    // 收回是尽力而为：core 断开时终端也随之不可达，调用方照常收到写布局失败。
  }
}

function swapTerminal(node: LayoutNode, from: string, to: string): LayoutNode {
  if (node.type === "row" || node.type === "column") {
    if (!node.children) return node;
    const children = node.children.map((child) => swapTerminal(child, from, to));
    return children.every((child, index) => child === node.children?.[index])
      ? node
      : { ...node, children };
  }
  if (node.type !== "block" || node.content?.terminal !== from) return node;
  return { ...node, content: { ...node.content, terminal: to } };
}

/** 文档里所有放着 `from` 的窗格改放 `to`；没有这样的窗格时原样返回。 */
function replaceInDocument(document: LayoutDocument, from: string, to: string): LayoutDocument {
  let changed = false;
  const spaces = document.spaces.map((space) => {
    const tabs = space.tabs.map((tab) => {
      const root = swapTerminal(tab.root, from, to);
      if (root === tab.root) return tab;
      changed = true;
      return { ...tab, root };
    });
    return tabs.every((tab, index) => tab === space.tabs[index]) ? space : { ...space, tabs };
  });
  return changed ? { ...document, spaces } : document;
}

const REPLACE_ATTEMPTS = 3;

/** 文档里有没有窗格放着这个终端。 */
export function layoutShowsTerminal(document: LayoutDocument | null, address: string): boolean {
  return !!document && replaceInDocument(document, address, "") !== document;
}

/** 关窗格/标签时要处理的终端：按当前布局取目标里的终端地址（同一个终端放两处只算一次）。 */
export function closingTerminals(document: LayoutDocument | null, intent: LayoutIntent): string[] {
  if (intent.kind !== "close-pane" && intent.kind !== "close-tab") return [];
  const space = document?.spaces.find(({ id }) => id === intent.spaceId);
  if (!space) return [];
  const tab = space.tabs.find(({ id }) => id === intent.tabId);
  if (!tab) return [];
  // close-tab 只涉及这个标签里的终端；别把同一 Space 其它标签的终端一起清标签或结束（SIGO-197 review）。
  if (intent.kind === "close-tab") return [...new Set(collectTerminalAddresses(tab.root, []))];
  const node = findLayoutNode(tab.root, intent.paneId);
  if (node?.type !== "block") return [];
  return [...new Set(collectTerminalAddresses(node, []))];
}

function findLayoutNode(node: LayoutNode, id: string): LayoutNode | undefined {
  if (node.id === id) return node;
  if (node.type !== "row" && node.type !== "column") return undefined;
  for (const child of node.children ?? []) {
    const found = findLayoutNode(child, id);
    if (found) return found;
  }
  return undefined;
}

function collectTerminalAddresses(node: LayoutNode, into: string[]): string[] {
  if (node.type === "row" || node.type === "column")
    for (const child of node.children ?? []) collectTerminalAddresses(child, into);
  else if (node.type === "block" && node.content?.terminal) into.push(node.content.terminal);
  return into;
}

/**
 * 重新运行后让原来显示旧终端的窗格改显示新终端（窗格 id、尺寸、标题不变）。不是用户发起的 intent，
 * 由环境在起完新终端后写入；版本冲突时按最新文档重试几次。文档里已经没有窗格放着旧终端（被关掉，
 * 或已被并发的重新运行替换）时返回 undefined，由调用方收回新终端。
 */
export async function replaceTerminal(
  documents: CoreDocuments,
  from: string,
  to: string,
): Promise<LayoutSnapshot | undefined> {
  for (let attempt = 0; ; attempt++) {
    const snapshot = await readLayout(documents);
    if (!snapshot.value) return undefined;
    const value = replaceInDocument(snapshot.value, from, to);
    if (value === snapshot.value) return undefined;
    const result = await documents.write(DOCUMENT, snapshot.version, value);
    if (result.kind === "result") return { ...layoutVersionSchema.parse(result.value), value };
    if (attempt + 1 >= REPLACE_ATTEMPTS) throw new Error("Layout kept changing.");
  }
}
