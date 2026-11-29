import {
  repositoryProjectionSchema,
  type RepositoryProjection,
  type RepositoryWorktree,
} from "@sigo/environment/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";
import { z } from "zod";

import { layoutSnapshotSchema, spaceDisplayName, type LayoutSnapshot } from "./contract.ts";

// 客户端共享的布局投影：读取回复的容错校验、侧栏 Spaces 按电脑和检出归组，以及 `hc machine` 状态文案。
// Web 与手机用同一份规则，避免各自复制后与 Herdr App 的顺序漂移（SIGO-201）。

/**
 * 布局读取的回复：布局快照，加上环境算出的各 Space 仓库投影（按 Space id 索引，ADR-0009）。
 * 没有接入仓库投影的环境（旧版 Companion）不带这一项，Space 行只显示名字。
 * `repositories` 在线上放宽成 unknown 后逐条校验：旧版 Companion 发的投影没有 commonDir/checkout
 * （SIGO-198），不能让一条旧投影把整份布局读取变成硬失败。`pendingRepositories` 是本轮算不出落点的
 * Space（终端已退出且 folder 不可用），侧栏据此暂不写回顺序。
 */
const layoutViewSchema = layoutSnapshotSchema.extend({
  repositories: z.record(z.string(), z.unknown()).optional(),
  pendingRepositories: z.array(z.string()).optional(),
});

export interface LayoutView extends LayoutSnapshot {
  repositories?: Record<string, RepositoryProjection>;
  pendingRepositories?: string[];
}

/**
 * 解析布局读取的回复：布局本身必须合法；每条仓库投影单独校验，认不出的丢掉，只影响那一行的分支信息。
 * 旧版 Companion 的旧形状投影（没有 commonDir/checkout）按此丢弃，不会让改名、关闭等编辑不可用。
 */
export function parseLayoutView(reply: unknown): LayoutView {
  const { repositories: raw, pendingRepositories, ...snapshot } = layoutViewSchema.parse(reply);
  const repositories: Record<string, RepositoryProjection> = {};
  for (const [spaceId, value] of Object.entries(raw ?? {})) {
    const parsed = repositoryProjectionSchema.safeParse(value);
    if (parsed.success) repositories[spaceId] = parsed.data;
  }
  return {
    ...snapshot,
    ...(raw && { repositories }),
    ...(pendingRepositories && { pendingRepositories }),
  };
}

/** 一个 `hc machine` 目标在侧栏里的展示：机器名、连接状态和断开时刻（SIGO-200）。 */
export interface SpaceMachine {
  name: string;
  state: string;
  since: number | null;
  why: string | null;
}

export interface ComputerSpace {
  coreId: string;
  spaceId: string;
  /** Space 名；布局里没起名时按所在 core 内的序号补「Space N」。 */
  name: string;
  /** 同名 Space 出现在别的 core 里时附上的 core 展示名，否则为空。 */
  core: string | undefined;
  /** Space 所在的 `hc machine` 目标；本机 core 上为空。 */
  machine?: SpaceMachine | undefined;
  /** Space 所在仓库和检出的摘要；环境没算出仓库时为空，只显示名字。 */
  repository?: SpaceRepository | undefined;
  /** Space 的启动目录；仓库投影暂时算不出时，工作树入口用它认出 Space 落在哪个检出（SIGO-199 review K4）。 */
  folder?: string | undefined;
  /** 关联工作树 Space：显示在该仓库第一个主检出 Space 下并缩进（SIGO-198）。 */
  nested: boolean;
}

export interface SpaceRepository {
  /** 仓库身份：Git 公共目录；同一目标（core）下相同才算同一个仓库。 */
  commonDir: string;
  /** Space 实际所在检出的根目录（工作树入口据此认出哪个检出已有 Space，SIGO-199）。 */
  path: string;
  /** Space 所在检出的分支；分离 HEAD 时是短提交号，没有检出时为 `""`。 */
  branch: string;
  /** 该检出落后上游的提交数，大于 0 才有。 */
  behind: number | undefined;
  /** 所在检出是关联工作树（仓库另有主检出）时为真。 */
  linked: boolean;
  /** `git worktree list` 的全部工作树，主工作树在第一个。 */
  worktrees: RepositoryWorktree[];
}

/** Space 行的仓库摘要：Space 实际所在检出的分支和落后数（SIGO-198），不是主工作树的。 */
export function spaceRepository(
  projection: RepositoryProjection | undefined,
): SpaceRepository | undefined {
  if (!projection) return undefined;
  const { checkout } = projection;
  return {
    commonDir: projection.commonDir,
    path: checkout.path,
    branch: checkout.branch ?? checkout.head ?? "",
    behind: checkout.behind && checkout.behind > 0 ? checkout.behind : undefined,
    linked: checkout.linked,
    worktrees: projection.worktrees,
  };
}

/** 仓库身份带上目标 core：不同 core（或不同机器）的同路径检出各有独立身份。 */
function repositoryKey(space: ComputerSpace): string | undefined {
  return space.repository ? `${space.coreId}\u0000${space.repository.commonDir}` : undefined;
}

/**
 * 按检出归组（SIGO-198，规则取自 Herdr App 的 `ordered()`）：先按现有顺序放非关联 Space，
 * 每个仓库第一个主检出 Space 后面紧跟该仓库的关联工作树 Space；关联 Space 移出原位。
 * 没有主检出 Space 的仓库不缩进，关联 Space 留在顶层。原有的相对顺序都不变，写回时能收敛。
 */
export function groupSpaces(rows: readonly ComputerSpace[]): ComputerSpace[] {
  const entries = rows.map((row) => ({ row, repo: repositoryKey(row) }));
  const mains = new Set(
    entries.flatMap(({ row, repo }) => (repo && !row.repository?.linked ? [repo] : [])),
  );
  const nested = ({ row, repo }: { row: ComputerSpace; repo: string | undefined }): boolean =>
    Boolean(repo && row.repository?.linked && mains.has(repo));
  const placed = new Set<string>();
  const out: ComputerSpace[] = [];
  for (const entry of entries) {
    if (nested(entry)) continue;
    out.push({ ...entry.row, nested: false });
    const { row, repo } = entry;
    if (!repo || row.repository?.linked || placed.has(repo)) continue;
    placed.add(repo);
    for (const kid of entries.filter((child) => nested(child) && child.repo === repo))
      out.push({ ...kid.row, nested: true });
  }
  return out;
}

type Core = TerminalDirectory["cores"][number];

/** 合并各 core 的布局为一组 Space 行：先按 core 在目录里的顺序，再按每个 core 内归组后的顺序。 */
export function computerSpaces(
  cores: readonly Core[],
  layouts: readonly (LayoutView | undefined)[],
): ComputerSpace[] {
  // 同一 core 可能经两条 socket 路径被发现：按 coreId 去重、保留第一次出现，避免 Space 行和 React key 重复，
  // 也让写回顺序的 id 列表和文档一致（SIGO-198 review J3）。
  const seen = new Set<string>();
  const unique = cores.flatMap((core, index) => {
    if (seen.has(core.coreId)) return [];
    seen.add(core.coreId);
    return [{ core, index }];
  });
  const rows = unique.flatMap(({ core, index: coreIndex }) =>
    groupSpaces(
      (layouts[coreIndex]?.value?.spaces ?? []).map((space, index) => ({
        coreId: core.coreId,
        spaceId: space.id,
        name: spaceDisplayName(space, index),
        core: undefined,
        machine: core.machine
          ? {
              name: core.machine.name,
              state: core.machine.state,
              since: core.machine.since,
              why: core.machine.why,
            }
          : undefined,
        repository: spaceRepository(layouts[coreIndex]?.repositories?.[space.id]),
        folder: typeof space.folder === "string" && space.folder.trim() ? space.folder : undefined,
        nested: false,
      })),
    ),
  );
  const coreNames = new Map(
    unique.map(({ core, index }) => [core.coreId, core.name || `core ${index + 1}`]),
  );
  const coresByName = new Map<string, Set<string>>();
  for (const { name, coreId } of rows)
    coresByName.set(name, (coresByName.get(name) ?? new Set()).add(coreId));
  return rows.map(({ coreId, spaceId, name, machine, repository, folder, nested }) => ({
    coreId,
    spaceId,
    name,
    // 机器行已经显示机器名，不再把同名的 core 名附一遍（SIGO-200 review L12）。
    core: !machine && (coresByName.get(name)?.size ?? 0) > 1 ? coreNames.get(coreId) : undefined,
    machine,
    repository,
    folder,
    nested,
  }));
}

/** 每个 core 文档应有的 Space 顺序；同一 Space 重复出现时只留一次，保证和文档的 id 集合一致。 */
export function spaceOrder(rows: readonly ComputerSpace[]): Map<string, string[]> {
  const order = new Map<string, string[]>();
  for (const row of rows) {
    const ids = order.get(row.coreId);
    if (!ids) {
      order.set(row.coreId, [row.spaceId]);
      continue;
    }
    if (!ids.includes(row.spaceId)) ids.push(row.spaceId);
  }
  return order;
}

/** `hc machine` 的连接状态：文案按 core 给出的状态词，恢复连接后目录和布局轮询会自动刷新。 */
export function machineStatusText(
  machine: Pick<SpaceMachine, "state" | "since">,
  now: number = Date.now(),
): string {
  switch (machine.state) {
    case "connected":
      return "在线";
    case "connecting":
      return "正在重连…";
    case "needs_login":
      return "需要重新登录";
    default: {
      if (!machine.since) return "已断开";
      const minutes = Math.max(1, Math.floor((now - machine.since) / 60_000));
      return `已断开 ${minutes} 分钟`;
    }
  }
}
