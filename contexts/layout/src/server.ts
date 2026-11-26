import {
  layoutIds,
  layoutSnapshotSchema,
  layoutVersionSchema,
  type LayoutDocument,
  type LayoutEdit,
  type LayoutIntent,
  type LayoutNode,
  type LayoutSnapshot,
} from "./contract.ts";

const DOCUMENT = "herdr-app";

export interface CoreDocuments {
  read(name: string): Promise<unknown>;
  write(
    name: string,
    version: number,
    value: LayoutDocument,
  ): Promise<{ kind: "result"; value: unknown } | { kind: "conflict" }>;
}

type EditResult =
  | { kind: "conflict"; snapshot: LayoutSnapshot }
  | { kind: "settled"; snapshot: LayoutSnapshot; obsolete: boolean };

export async function readLayout(documents: CoreDocuments): Promise<LayoutSnapshot> {
  return layoutSnapshotSchema.parse(await documents.read(DOCUMENT));
}

export async function editLayout(
  documents: CoreDocuments,
  { version, intent }: LayoutEdit,
): Promise<EditResult> {
  const snapshot = await readLayout(documents);
  if (snapshot.version !== version) return { kind: "conflict", snapshot };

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

function pane(id: string, terminal: string): LayoutNode {
  return { id, type: "block", content: { terminal } };
}

function hasPane(node: LayoutNode, id: string): boolean {
  return (
    (node.type === "block" && node.id === id) ||
    ((node.type === "row" || node.type === "column") &&
      (node.children?.some((child) => hasPane(child, id)) ?? false))
  );
}

type PaneEdit = Extract<LayoutIntent, { kind: "split-pane" | "close-pane" }>;

function editPane(node: LayoutNode, intent: PaneEdit): LayoutNode | null | undefined {
  if (node.type === "block" && node.id === intent.paneId) {
    if (intent.kind === "close-pane") return null;
    const { paneId, groupId } = layoutIds(intent);
    const weight = node.size?.weight;
    return {
      id: groupId,
      type: intent.direction === "right" ? "row" : "column",
      ...(weight !== undefined && { size: { weight } }),
      children: [
        node,
        {
          ...pane(paneId, intent.terminal),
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

function newTab(tabId: string, paneId: string, terminal: string, name?: string) {
  return {
    id: tabId,
    ...(name && { name }),
    root: { id: tabId, type: "row", children: [pane(paneId, terminal)] },
  };
}

function applyIntent(document: LayoutDocument, intent: LayoutIntent): LayoutDocument | undefined {
  const ids = "id" in intent ? layoutIds(intent) : undefined;
  if (intent.kind === "create-space") {
    const { spaceId, tabId, paneId } = layoutIds(intent);
    if (document.spaces.some(({ id }) => id === spaceId)) return document;
    return {
      ...document,
      spaces: [
        ...document.spaces,
        {
          id: spaceId,
          name: intent.name,
          folder: "",
          tabs: [newTab(tabId, paneId, intent.terminal)],
        },
      ],
    };
  }

  const space = document.spaces.find(({ id }) => id === intent.spaceId);
  if (!space) return undefined;
  const withSpace = (next: LayoutDocument["spaces"][number] | undefined): LayoutDocument => ({
    ...document,
    spaces: document.spaces.flatMap((item) => (item === space ? (next ? [next] : []) : [item])),
  });
  if (intent.kind === "rename" && intent.tabId === undefined) {
    if (space.name === intent.name) return document;
    return withSpace({ ...space, name: intent.name });
  }
  if (intent.kind === "create-tab") {
    const { tabId, paneId } = layoutIds(intent);
    if (space.tabs.some(({ id }) => id === tabId)) return document;
    const tab = newTab(tabId, paneId, intent.terminal, intent.name);
    return {
      ...document,
      spaces: document.spaces.map((item) =>
        item === space ? { ...space, tabs: [...space.tabs, tab] } : item,
      ),
    };
  }

  const tab = space.tabs.find(({ id }) => id === intent.tabId);
  if (!tab) return undefined;
  // 和关闭最后一个窗格一致：Space 的最后一个标签关掉后，Space 一并去掉。
  if (intent.kind === "close-tab") {
    const tabs = space.tabs.filter((item) => item !== tab);
    return withSpace(tabs.length ? { ...space, tabs } : undefined);
  }
  if (intent.kind === "rename") {
    if (tab.name === intent.name) return document;
    return withSpace({
      ...space,
      tabs: space.tabs.map((item) => (item === tab ? { ...tab, name: intent.name } : item)),
    });
  }
  if (intent.kind === "move-tab") {
    const from = space.tabs.indexOf(tab);
    const to = Math.min(intent.index, space.tabs.length - 1);
    if (from === to) return document;
    return withSpace({ ...space, tabs: space.tabs.toSpliced(from, 1).toSpliced(to, 0, tab) });
  }
  if (intent.kind === "resize-split") {
    const root = resizeSplit(tab.root, intent);
    if (!root) return undefined;
    if (root === tab.root) return document;
    return withSpace({
      ...space,
      tabs: space.tabs.map((item) => (item === tab ? { ...tab, root } : item)),
    });
  }
  if (ids && hasPane(tab.root, ids.paneId)) return document;
  const root = editPane(tab.root, intent);
  if (root === undefined) return undefined;
  const tabs = space.tabs.flatMap((item) =>
    item === tab ? (root ? [{ ...tab, root }] : []) : [item],
  );
  return withSpace(tabs.length ? { ...space, tabs } : undefined);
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

/**
 * 重新运行后让原来显示旧终端的窗格改显示新终端（窗格 id、尺寸、标题不变）。不是用户发起的 intent，
 * 由环境在起完新终端后写入；版本冲突时按最新文档重试几次。
 */
export async function replaceTerminal(
  documents: CoreDocuments,
  from: string,
  to: string,
): Promise<LayoutSnapshot> {
  for (let attempt = 0; ; attempt++) {
    const snapshot = await readLayout(documents);
    if (!snapshot.value) return snapshot;
    const value = replaceInDocument(snapshot.value, from, to);
    if (value === snapshot.value) return snapshot;
    const result = await documents.write(DOCUMENT, snapshot.version, value);
    if (result.kind === "result") return { ...layoutVersionSchema.parse(result.value), value };
    if (attempt + 1 >= REPLACE_ATTEMPTS) throw new Error("Layout kept changing.");
  }
}
