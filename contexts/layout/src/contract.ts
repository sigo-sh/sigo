import { z } from "zod";

const id = z.string().min(1).max(256);
const name = z.string().trim().min(1).max(100);
const version = z.number().int().nonnegative();

export const MAX_SPLIT_WEIGHT = 1_000_000;

const nodeBase = z.object({ id, type: z.string() });
const nodeAppearance: z.ZodObject<{
  id: z.ZodString;
  type: z.ZodString;
  title: z.ZodOptional<z.ZodNullable<z.ZodString>>;
  size: z.ZodOptional<
    z.ZodNullable<
      z.ZodObject<{
        weight: z.ZodOptional<z.ZodNumber>;
      }>
    >
  >;
}> = nodeBase.extend({
  title: z.string().nullish(),
  size: z.object({ weight: z.number().positive().optional() }).nullish(),
});

export type LayoutNode = z.infer<typeof nodeAppearance> & {
  children?: LayoutNode[] | undefined;
  content?: { terminal?: string | undefined } | null | undefined;
};

const nodeSchema: z.ZodType<LayoutNode> = z.union([
  nodeAppearance.extend({
    type: z.literal("block"),
    content: z.object({ terminal: id.optional() }).nullish(),
  }),
  nodeAppearance.extend({
    type: z.enum(["row", "column"]),
    get children() {
      return z.array(nodeSchema);
    },
  }),
  nodeBase.refine(({ type }) => type !== "block" && type !== "row" && type !== "column"),
]);

const tab = z.looseObject({ id, name: z.string().nullish(), root: nodeSchema });
const space = z.looseObject({
  id,
  name: z.string().nullish(),
  /** 终端实际启动目录（SIGO-197）：首终端目录不可用时，其它客户端按它显示自动名称、推断所在检出。 */
  folder: z.string().nullish(),
  tabs: z.array(tab),
});
const documentShape: z.ZodObject<
  {
    spaces: z.ZodArray<
      z.ZodObject<
        {
          id: z.ZodString;
          name: z.ZodOptional<z.ZodNullable<z.ZodString>>;
          folder: z.ZodOptional<z.ZodNullable<z.ZodString>>;
          tabs: z.ZodArray<
            z.ZodObject<
              {
                id: z.ZodString;
                name: z.ZodOptional<z.ZodNullable<z.ZodString>>;
                root: z.ZodType<LayoutNode, unknown, z.core.$ZodTypeInternals<LayoutNode>>;
              },
              z.core.$loose
            >
          >;
        },
        z.core.$loose
      >
    >;
  },
  z.core.$loose
> = z.looseObject({ spaces: z.array(space) });
export type LayoutDocument = z.infer<typeof documentShape>;
const layoutDocumentSchema = z.custom<LayoutDocument>(
  // 验证可识别的结构，写回时保留 core 原有的 JSON 属性。
  (value) => documentShape.safeParse(value).success,
);

export const layoutVersionSchema: z.ZodObject<{
  version: z.ZodNumber;
}> = z.object({ version });
export const layoutSnapshotSchema: z.ZodObject<{
  version: z.ZodNumber;
  value: z.ZodNullable<
    z.ZodCustom<
      {
        [x: string]: unknown;
        spaces: {
          [x: string]: unknown;
          id: string;
          tabs: {
            [x: string]: unknown;
            id: string;
            root: LayoutNode;
            name?: string | null | undefined;
          }[];
          name?: string | null | undefined;
        }[];
      },
      {
        [x: string]: unknown;
        spaces: {
          [x: string]: unknown;
          id: string;
          tabs: {
            [x: string]: unknown;
            id: string;
            root: LayoutNode;
            name?: string | null | undefined;
          }[];
          name?: string | null | undefined;
        }[];
      }
    >
  >;
}> = layoutVersionSchema.extend({
  value: layoutDocumentSchema.nullable(),
});
export type LayoutSnapshot = z.infer<typeof layoutSnapshotSchema>;

const creationId = z.uuid();
const terminal = id;
const tabTarget = { spaceId: id, tabId: id };
const paneTarget = { ...tabTarget, paneId: id };
const direction: z.ZodEnum<{ right: "right"; down: "down" }> = z.enum(["right", "down"]);
type SplitTarget = {
  paneId: z.ZodString;
  spaceId: z.ZodString;
  tabId: z.ZodString;
  direction: typeof direction;
};
const splitTarget: SplitTarget = { ...paneTarget, direction };
/** 客户端给出的启动目录（目标机上的绝对路径）；环境核对可用后才用它，否则退回主目录。 */
const folder = z.string().trim().min(1).max(4096);

/** 新终端放在哪：新 Space、某个 Space 的新标签，或拆分某个窗格（ADR-0008）。 */
type TerminalPlacementSchema = z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{
      kind: z.ZodLiteral<"space">;
      name: z.ZodOptional<z.ZodString>;
      folder: z.ZodOptional<z.ZodString>;
    }>,
    z.ZodObject<{ kind: z.ZodLiteral<"tab">; spaceId: z.ZodString }>,
    z.ZodObject<SplitTarget & { kind: z.ZodLiteral<"split"> }>,
    z.ZodObject<
      SplitTarget & {
        kind: z.ZodLiteral<"split-current-directory">;
        terminal: z.ZodNullable<z.ZodString>;
      }
    >,
  ],
  "kind"
>;
export const terminalPlacementSchema: TerminalPlacementSchema = z.discriminatedUnion("kind", [
  // 新 Space 的名字可以不给：不给（或以后清空）就按首个终端当前所在的检出/目录自动命名（SIGO-197）。
  // folder 是「＋」时目标机上焦点终端的实际 cwd；不给或不可用时环境退回主目录。
  z.object({ kind: z.literal("space"), name: name.optional(), folder: folder.optional() }),
  z.object({ kind: z.literal("tab"), spaceId: id }),
  z.object({ ...splitTarget, kind: z.literal("split") }),
  // 独立的放置方式让旧版环境拒绝请求，避免忽略目录继承后在别处启动。
  z.object({
    ...splitTarget,
    kind: z.literal("split-current-directory"),
    terminal: terminal.nullable(),
  }),
]);
export type TerminalPlacement = z.infer<typeof terminalPlacementSchema>;

/** 运行什么：只开登录 shell，或在登录 shell 里跑一条命令（agent 预设只是命令文本的预填）。 */
type TerminalLaunchSchema = z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{ kind: z.ZodLiteral<"shell"> }>,
    z.ZodObject<{ kind: z.ZodLiteral<"command">; command: z.ZodString }>,
  ],
  "kind"
>;
export const MAX_TERMINAL_COMMAND_LENGTH = 1000;
export const terminalLaunchSchema: TerminalLaunchSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("shell") }),
  z.object({
    kind: z.literal("command"),
    command: z.string().trim().min(1).max(MAX_TERMINAL_COMMAND_LENGTH),
  }),
]);
export type TerminalLaunch = z.infer<typeof terminalLaunchSchema>;

/** 新建 worktree 的名字：沿用 core 终端名的字符集（ADR-0008），只能是目录名的一段，不含 `.`、`/`。 */
export const worktreeNameSchema: z.ZodString = z.string().regex(/^[a-z0-9_-]{1,32}$/);

/**
 * 新建 worktree 的分支名：这里只挡掉明显不行的（以 `-` 开头会被当成选项、`@{` 会被 git 展开成别的分支、
 * 空白和控制字符）；环境再用 `git check-ref-format --branch` 定论。
 */
export const worktreeBranchSchema: z.ZodString = z
  .string()
  .min(1)
  .max(255)
  .regex(/^(?!-)(?!.*@\{)[^\s\p{Cc}]+$/u);

/** 新建 worktree（ADR-0008）：在 Space 所在仓库旁 `<仓库名>.worktrees/<name>` 建工作树，分支从所选工作树的 HEAD 创建。 */
type NewWorktreeSchema = z.ZodObject<{ name: z.ZodString; branch: z.ZodString }>;
export const newWorktreeSchema: NewWorktreeSchema = z.object({
  name: worktreeNameSchema,
  branch: worktreeBranchSchema,
});
export type NewWorktree = z.infer<typeof newWorktreeSchema>;

type CreateTerminalIntentSchema = z.ZodObject<{
  kind: z.ZodLiteral<"create-terminal">;
  id: z.ZodUUID;
  placement: TerminalPlacementSchema;
  run: TerminalLaunchSchema;
  worktree: z.ZodNullable<z.ZodString>;
  newWorktree: z.ZodOptional<NewWorktreeSchema>;
  name: z.ZodOptional<z.ZodString>;
}>;
type SplitPaneIntentSchema = z.ZodObject<{
  id: z.ZodUUID;
  terminal: z.ZodString;
  direction: typeof direction;
  paneId: z.ZodString;
  spaceId: z.ZodString;
  tabId: z.ZodString;
  kind: z.ZodLiteral<"split-pane">;
}>;
/** 关掉窗格或标签后里面的终端怎么处理：keep 保留运行（默认，清掉共享标签防止被另一端挂回），end 结束。 */
const closeDisposition = z.enum(["keep", "end"]).optional();

type ClosePaneIntentSchema = z.ZodObject<{
  paneId: z.ZodString;
  spaceId: z.ZodString;
  tabId: z.ZodString;
  kind: z.ZodLiteral<"close-pane">;
  disposition: z.ZodOptional<z.ZodEnum<{ keep: "keep"; end: "end" }>>;
}>;
type CloseTabIntentSchema = z.ZodObject<{
  spaceId: z.ZodString;
  tabId: z.ZodString;
  kind: z.ZodLiteral<"close-tab">;
  disposition: z.ZodOptional<z.ZodEnum<{ keep: "keep"; end: "end" }>>;
}>;
/** 重命名可以清空（SIGO-197）：空名表示恢复按首个终端位置自动命名。 */
const renameName = z.string().trim().max(100);

type RenameIntentSchema = z.ZodObject<{
  kind: z.ZodLiteral<"rename">;
  spaceId: z.ZodString;
  tabId: z.ZodOptional<z.ZodString>;
  name: z.ZodString;
}>;
type MoveTabIntentSchema = z.ZodObject<{
  spaceId: z.ZodString;
  tabId: z.ZodString;
  kind: z.ZodLiteral<"move-tab">;
  index: z.ZodNumber;
}>;
type SplitSizeSchema = z.ZodObject<{ id: z.ZodString; weight: z.ZodNumber }>;
type ResizeSplitIntentSchema = z.ZodObject<{
  spaceId: z.ZodString;
  tabId: z.ZodString;
  kind: z.ZodLiteral<"resize-split">;
  splitId: z.ZodString;
  sizes: z.ZodArray<SplitSizeSchema>;
}>;
/** 侧栏按检出归组后的完整 Space 顺序（SIGO-198）；id 集合必须和当前文档完全一致，否则按过期处理。 */
type ReorderSpacesIntentSchema = z.ZodObject<{
  kind: z.ZodLiteral<"reorder-spaces">;
  order: z.ZodArray<z.ZodString>;
}>;
type LayoutIntentSchema = z.ZodDiscriminatedUnion<
  [
    CreateTerminalIntentSchema,
    SplitPaneIntentSchema,
    ClosePaneIntentSchema,
    CloseTabIntentSchema,
    RenameIntentSchema,
    MoveTabIntentSchema,
    ResizeSplitIntentSchema,
    ReorderSpacesIntentSchema,
  ],
  "kind"
>;

export const layoutIntentSchema: LayoutIntentSchema = z.discriminatedUnion("kind", [
  // 新建终端（ADR-0008）：环境先经 core run 开终端，再按 placement 写布局；写布局失败就 kill 刚开的终端。
  // worktree 是环境给出的工作树标识（仓库投影里的工作树），由环境解析成 cwd；Space 没有所在仓库时为 null，用主目录。
  // newWorktree 给了就先在该仓库新建工作树（分支从 worktree 指的工作树的 HEAD 创建），终端开在新工作树里。
  // name 是任务名：写进终端 labels、窗格标题，放新标签时也作标签名。
  z.object({
    kind: z.literal("create-terminal"),
    id: creationId,
    placement: terminalPlacementSchema,
    run: terminalLaunchSchema,
    worktree: z.string().min(1).max(4096).nullable(),
    newWorktree: newWorktreeSchema.optional(),
    name: name.optional(),
  }),
  // 把一个已有终端放进焦点窗格旁边的新窗格。
  z.object({
    kind: z.literal("split-pane"),
    ...paneTarget,
    id: creationId,
    terminal,
    direction,
  }),
  z.object({ kind: z.literal("close-pane"), ...paneTarget, disposition: closeDisposition }),
  z.object({ kind: z.literal("close-tab"), ...tabTarget, disposition: closeDisposition }),
  // 重命名 Space（不带 tabId）或其中的标签（带 tabId），两者共用一个 intent。空名恢复自动命名。
  z.object({ kind: z.literal("rename"), spaceId: id, tabId: id.optional(), name: renameName }),
  // 把标签挪到同一 Space 里的第 index 位（从 0 起，超出时放到最后）。
  z.object({ kind: z.literal("move-tab"), ...tabTarget, index: z.number().int().nonnegative() }),
  // 拖动分隔线松手后写回一组窗格的权重：splitId 是 row/column 节点，sizes 按顺序列出它的全部子节点。
  // 子节点和发起拖动时对不上（被别的设备拆分、关闭或换序）时按过期处理，不写入。
  z.object({
    kind: z.literal("resize-split"),
    ...tabTarget,
    splitId: id,
    sizes: z
      .array(z.object({ id, weight: z.number().positive().max(MAX_SPLIT_WEIGHT) }))
      .min(2)
      .max(64),
  }),
  // 按检出归组后的 Space 顺序写回共享文档（SIGO-198）：与 Herdr App 的 space.move 收敛到同一顺序。
  // 只重排已有的 Space，不增删；id 集合和文档对不上（另一端刚新建或关闭）时按过期处理，不写。
  z.object({ kind: z.literal("reorder-spaces"), order: z.array(id).max(1024) }),
]);
export type LayoutIntent = z.infer<typeof layoutIntentSchema>;

/** 环境认得的 intent 种类。 */
export const layoutIntentKinds: readonly LayoutIntent["kind"][] = layoutIntentSchema.options.map(
  (option) => option.shape.kind.value,
);

/**
 * 请求体里的 intent 种类不认得（例如 SIGO-111 起删掉的 `create-space` / `create-tab`）。环境据此回
 * `unsupported_intent`，和形状不对的 `invalid_request` 区分开，旧客户端能看出是协议变了（ADR-0008）。
 */
export function isUnsupportedIntent(body: unknown): boolean {
  const kind = z.object({ intent: z.object({ kind: z.string() }) }).safeParse(body);
  return kind.success && !(layoutIntentKinds as readonly string[]).includes(kind.data.intent.kind);
}

export const layoutTargetSchema: z.ZodObject<{
  coreId: z.ZodString;
}> = z.object({ coreId: id });
/** `/api/layout/watch` 订阅目标：兼容单 core（`coreId`）与多 core 复用单条连接（`coreIds`）。 */
export const layoutWatchTargetSchema: z.ZodUnion<
  readonly [z.ZodObject<{ coreId: z.ZodString }>, z.ZodObject<{ coreIds: z.ZodArray<z.ZodString> }>]
> = z.union([layoutTargetSchema, z.object({ coreIds: z.array(id).min(1).max(64) })]);
export const layoutEditSchema: z.ZodObject<{
  coreId: z.ZodString;
  version: z.ZodNumber;
  intent: LayoutIntentSchema;
}> = layoutTargetSchema.extend({
  version,
  intent: layoutIntentSchema,
});
export type LayoutEdit = z.infer<typeof layoutEditSchema>;

const layoutReleaseFailureSchema: z.ZodObject<{
  address: z.ZodString;
  operation: z.ZodEnum<{ label: "label"; end: "end" }>;
  reason: z.ZodEnum<{ unconfirmed: "unconfirmed"; still_in_layout: "still_in_layout" }>;
}> = z.object({
  address: z.string(),
  operation: z.enum(["label", "end"]),
  reason: z.enum(["unconfirmed", "still_in_layout"]),
});
export type LayoutReleaseFailure = z.infer<typeof layoutReleaseFailureSchema>;

export const layoutReceiptSchema: z.ZodObject<{
  snapshot: z.ZodObject<{
    version: z.ZodNumber;
    value: z.ZodNullable<
      z.ZodCustom<
        {
          [x: string]: unknown;
          spaces: {
            [x: string]: unknown;
            id: string;
            tabs: {
              [x: string]: unknown;
              id: string;
              root: LayoutNode;
              name?: string | null | undefined;
            }[];
            name?: string | null | undefined;
          }[];
        },
        {
          [x: string]: unknown;
          spaces: {
            [x: string]: unknown;
            id: string;
            tabs: {
              [x: string]: unknown;
              id: string;
              root: LayoutNode;
              name?: string | null | undefined;
            }[];
            name?: string | null | undefined;
          }[];
        }
      >
    >;
  }>;
  obsolete: z.ZodBoolean;
  createdPaneId: z.ZodOptional<z.ZodString>;
  releaseFailures: z.ZodOptional<z.ZodArray<typeof layoutReleaseFailureSchema>>;
}> = z.object({
  snapshot: layoutSnapshotSchema,
  obsolete: z.boolean(),
  createdPaneId: id.optional(),
  releaseFailures: z.array(layoutReleaseFailureSchema).optional(),
});

/**
 * 布局变化流的一条事件（`/api/layout/watch`，NDJSON）：订阅和重连时先给当前快照，之后文档版本变化各给一次。
 * 除布局本身外只带不读 Git 的轻量信息：各 Space 的首终端落点和用户主目录，用于和完整读取一致地起名；
 * 仓库投影仍随下一次完整读取刷新（ADR-0017）。
 */
type LayoutStreamEventSchema = z.ZodObject<{
  kind: z.ZodLiteral<"snapshot">;
  coreId: z.ZodOptional<z.ZodString>;
  snapshot: typeof layoutSnapshotSchema;
  places: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
  home: z.ZodOptional<z.ZodString>;
}>;
export const layoutStreamEventSchema: LayoutStreamEventSchema = z.object({
  kind: z.literal("snapshot"),
  coreId: id.optional(),
  snapshot: layoutSnapshotSchema,
  places: z.record(z.string(), z.string().max(4096)).optional(),
  home: z.string().max(4096).optional(),
});
export type LayoutStreamEvent = z.infer<typeof layoutStreamEventSchema>;

/** 布局流单条事件的上限：布局文档本身最大 1 MiB，留出包装的余量。 */
const MAX_LAYOUT_EVENT_LENGTH = 2 * 1024 * 1024;

/** 按行读布局流；一条事件超上限或最后一行不完整就报错，由客户端重连后从新快照开始。 */
export async function* readLayoutEvents(
  chunks: AsyncIterable<string>,
): AsyncGenerator<LayoutStreamEvent> {
  let pending = "";
  for await (const chunk of chunks) {
    pending += chunk;
    let start = 0;
    for (let end = pending.indexOf("\n"); end !== -1; end = pending.indexOf("\n", start)) {
      if (end - start > MAX_LAYOUT_EVENT_LENGTH) throw new Error("Layout event exceeds limit.");
      yield layoutStreamEventSchema.parse(JSON.parse(pending.slice(start, end)));
      start = end + 1;
    }
    pending = pending.slice(start);
    if (pending.length > MAX_LAYOUT_EVENT_LENGTH) throw new Error("Layout event exceeds limit.");
  }
  if (pending) throw new Error("Incomplete layout event.");
}

export interface TerminalSpace {
  spaceId: string;
  /** Space 展示名；布局里没起名时按首个终端的实际位置、再按它在布局里的序号补「Space N」。 */
  name: string;
}

/** Space 展示名的来源：Git 检出根、首个终端落点和目标机用户主目录。 */
export interface SpaceNameSources {
  /** Space 所在检出的根目录；有仓库投影时优先用它，worktree 的目录名才不会被子目录顶替。 */
  checkoutPath?: string | null | undefined;
  /** 首个有 cwd 的终端落点；没有仓库时用它，和 Herdr App 的 place 一致。 */
  place?: string | null | undefined;
  /** 目标机用户主目录；只用于把主目录显示成 `~`（Herdr App 的 folder_name）。 */
  home?: string | null | undefined;
}

/** 一个文件夹的展示名：最后一段；主目录显示 `~`（与 Herdr App 的 folder_name 一致）。 */
export function folderName(
  path: string | null | undefined,
  home?: string | null,
): string | undefined {
  const full = path?.trim();
  if (!full) return undefined;
  const trimmed = full.replace(/[\\/]+$/, "");
  const homePath = home?.trim().replace(/[\\/]+$/, "");
  if (homePath && trimmed === homePath) return "~";
  if (!trimmed) return full.slice(0, 1);
  return trimmed.split(/[\\/]/).findLast(Boolean) ?? trimmed;
}

/**
 * Space 的展示名：显式名称 > 检出/首终端落点目录名 > Space folder 目录名 > 「Space N」。
 * 与 Herdr App 的 `space_name()` 一致：首终端换目录后名称跟着它，而不是停在创建时的 folder。
 */
export function spaceDisplayName(
  space: { name?: string | null | undefined; folder?: string | null | undefined },
  index: number,
  sources?: SpaceNameSources,
): string {
  const path = sources?.checkoutPath || sources?.place || space.folder;
  return space.name?.trim() || folderName(path, sources?.home) || `Space ${index + 1}`;
}

/**
 * Space 的落点：布局顺序里第一个有 cwd 的终端，没有时用 Space 的 folder（首个终端的实际启动目录）。
 * 仓库投影和展示名共用这一处，名字和分支不会来自两个不同的目录（ADR-0019）。
 */
export function spacePlace(
  space: LayoutDocument["spaces"][number],
  cwds: ReadonlyMap<string, string>,
): string | undefined {
  for (const terminal of paneTerminals(space)) {
    const cwd = cwds.get(terminal);
    if (cwd) return cwd;
  }
  const folder = space.folder;
  return typeof folder === "string" && folder.trim() ? folder.trim() : undefined;
}

/** 一份布局里各 Space 的落点，按 Space id 索引；算不出落点的 Space 不出现。 */
export function spacePlaces(
  document: LayoutDocument | null | undefined,
  cwds: ReadonlyMap<string, string>,
): Record<string, string> {
  const places: Record<string, string> = {};
  for (const space of document?.spaces ?? []) {
    const place = spacePlace(space, cwds);
    if (place) places[space.id] = place;
  }
  return places;
}

function containsTerminal(node: LayoutNode, terminal: string): boolean {
  if (node.type === "row" || node.type === "column")
    return (node.children ?? []).some((child) => containsTerminal(child, terminal));
  return node.type === "block" && node.content?.terminal === terminal;
}

/** 按 Space 和它在布局里的序号起名；调用方传入与侧栏相同的 `spaceName()`。 */
export type SpaceNameOf = (space: LayoutDocument["spaces"][number], index: number) => string;

/**
 * 终端所属的 Space：按布局文档顺序取第一个出现的位置。
 * 终端不在任何窗格里（或布局还没读到时）返回 undefined，调用方退回其它副标题。
 */
export function spaceOfTerminal(
  document: LayoutDocument | null | undefined,
  terminal: string,
  nameOf: SpaceNameOf = spaceDisplayName,
): TerminalSpace | undefined {
  if (!terminal) return undefined;
  const spaces = document?.spaces ?? [];
  for (const [index, space] of spaces.entries()) {
    if (space.tabs.some(({ root }) => containsTerminal(root, terminal)))
      return { spaceId: space.id, name: nameOf(space, index) };
  }
  return undefined;
}

function collectTerminals(node: LayoutNode, into: string[]): void {
  if (node.type === "row" || node.type === "column")
    for (const child of node.children ?? []) collectTerminals(child, into);
  else if (node.type === "block" && node.content?.terminal) into.push(node.content.terminal);
}

/** 一个窗格树里的终端，按布局顺序，一个窗格一项（同一终端放进两个窗格就出现两次）。 */
export function nodeTerminals(node: LayoutNode): string[] {
  const terminals: string[] = [];
  collectTerminals(node, terminals);
  return terminals;
}

/** Space 各标签里每个窗格放的终端，按布局顺序，一个窗格一项（同一终端放进两个窗格就出现两次）。 */
export function paneTerminals(space: LayoutDocument["spaces"][number]): string[] {
  const terminals: string[] = [];
  for (const { root } of space.tabs) {
    for (const terminal of nodeTerminals(root)) terminals.push(terminal);
  }
  return terminals;
}

export function layoutIds(intent: { id: string }) {
  const suffix = intent.id.replaceAll("-", "");
  return {
    spaceId: `sp${suffix}`,
    tabId: `tb${suffix}`,
    paneId: `p${suffix}`,
    groupId: `g${suffix}`,
  };
}
