import {
  repositoryProjectionSchema,
  type RepositoryProjection,
  type RepositoryWorktree,
} from "@sigo/environment/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";
import { z } from "zod";

import {
  layoutSnapshotSchema,
  spaceDisplayName,
  type LayoutDocument,
  type LayoutSnapshot,
} from "./contract.ts";

// 客户端共享的布局投影：读取回复的容错校验、侧栏 Spaces 按电脑和检出归组，以及 `hc machine` 状态文案。
// Web 与手机用同一份规则，避免各自复制后与 Herdr App 的顺序漂移（SIGO-201）。

/**
 * 布局读取的回复：布局快照，加上环境算出的各 Space 仓库投影（按 Space id 索引，ADR-0009）。
 * 没有接入仓库投影的环境（旧版 Companion）不带这一项，Space 行只显示名字。
 * `repositories` 和 `places` 在线上放宽成 unknown 后逐条校验：旧版 Companion 发的投影没有 commonDir/checkout
 * （SIGO-198），也不能让一条坏路径把整份布局读取变成硬失败。`pendingRepositories` 是本轮算不出落点的
 * Space（终端已退出且 folder 不可用），侧栏据此暂不写回顺序。
 */
const layoutViewSchema = layoutSnapshotSchema.extend({
  repositories: z.record(z.string(), z.unknown()).optional(),
  places: z.record(z.string(), z.unknown()).optional(),
  home: z.string().max(4096).optional(),
  pendingRepositories: z.array(z.string()).optional(),
});

function parsePlaces(raw: Record<string, unknown> | undefined): Record<string, string> {
  const places: Record<string, string> = {};
  for (const [spaceId, value] of Object.entries(raw ?? {})) {
    const parsed = z.string().trim().min(1).max(4096).safeParse(value);
    if (parsed.success) places[spaceId] = parsed.data;
  }
  return places;
}

export interface LayoutView extends LayoutSnapshot {
  repositories?: Record<string, RepositoryProjection>;
  /** 各 Space 的首终端落点；和 repositories 同一轮计算，用于空名称 Space 的展示名。 */
  places?: Record<string, string>;
  /** Companion 用户主目录；只用于把主目录显示成 `~`。 */
  home?: string;
  pendingRepositories?: string[];
}

/**
 * 解析布局读取的回复：布局本身必须合法；每条仓库投影和落点单独校验，认不出的丢掉，只影响那一行。
 * 旧版 Companion 的旧形状投影（没有 commonDir/checkout）按此丢弃，不会让改名、关闭等编辑不可用。
 */
export function parseLayoutView(reply: unknown): LayoutView {
  const {
    repositories: raw,
    places: rawPlaces,
    home,
    pendingRepositories,
    ...snapshot
  } = layoutViewSchema.parse(reply);
  const repositories: Record<string, RepositoryProjection> = {};
  for (const [spaceId, value] of Object.entries(raw ?? {})) {
    const parsed = repositoryProjectionSchema.safeParse(value);
    if (parsed.success) repositories[spaceId] = parsed.data;
  }
  return {
    ...snapshot,
    ...(raw && { repositories }),
    ...(rawPlaces && { places: parsePlaces(rawPlaces) }),
    ...(home && { home }),
    ...(pendingRepositories && { pendingRepositories }),
  };
}

/**
 * 一个 Space 在布局视图里的展示名。仓库检出路径优先于首终端落点：worktree 的目录名来自检出根，
 * 首终端当前可能在它下面的子目录。旧版 Companion 没有 places 时退回 folder，保持向后兼容。
 */
export function spaceName(
  space: LayoutDocument["spaces"][number],
  index: number,
  view: Pick<LayoutView, "repositories" | "places" | "home">,
): string {
  const repository = view.repositories?.[space.id];
  return spaceDisplayName(space, index, {
    checkoutPath: repository?.checkout.path,
    place: view.places?.[space.id],
    home: view.home,
  });
}

/** 一个 `hc machine` 目标在侧栏里的展示：机器名、连接状态和断开时刻（SIGO-200 / SIGO-259）。 */
export interface SpaceMachine {
  name: string;
  state: string;
  rawState?: string | null | undefined;
  since: number | null;
  why: string | null;
  expectedId?: string | undefined;
  actualId?: string | undefined;
}

export interface ComputerSpace {
  coreId: string;
  spaceId: string;
  /** Space 名；布局里没起名时按首终端所在检出/目录自动命名，再退回「Space N」。 */
  name: string;
  /** 同名 Space 出现在别的 core 里时附上的 core 展示名，否则为空。 */
  core: string | undefined;
  /** Space 所在的 `hc machine` 目标；本机 core 上为空。 */
  machine?: SpaceMachine | undefined;
  /** Space 所在仓库和检出的摘要；环境没算出仓库时为空，只显示名字。 */
  repository?: SpaceRepository | undefined;
  /** Space 的启动目录；仓库投影暂时算不出时，工作树入口用它认出 Space 落在哪个检出（SIGO-199 review K4）。 */
  folder?: string | undefined;
  /**
   * Git 无法回答时从落点/folder 推断的父检出：worktree 目录已删除，仓库投影为空，
   * 仍可按 `<repo>/.worktrees/<name>` 或 `<repo>.worktrees/<name>` 归到已有的主检出 Space 下。
   * 只用于归组，不据此伪造分支（SIGO-195）。
   */
  worktreeParent?: string | undefined;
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
  return space.repository ? `${space.coreId}\u0000repo:${space.repository.commonDir}` : undefined;
}

function trimPath(path: string): string {
  return path.trim().replace(/[\\/]+$/, "");
}

function pathKey(space: ComputerSpace, path: string): string {
  return `${space.coreId}\u0000path:${trimPath(path)}`;
}

/**
 * Git 回答不了时（worktree 目录已删除、prunable），从路径约定推断父检出：
 * `repo/.worktrees/name` 和 `repo.worktrees/name` 都是 Sigo/Herdr 常见布局。
 * 只返回父检出路径；是否真的有对应主 Space 由 groupSpaces 再核对。
 */
function inferWorktreeParent(...paths: (string | undefined)[]): string | undefined {
  for (const raw of paths) {
    const path = raw?.trim();
    if (!path) continue;
    const nested = /^(.*)[\\/]\.worktrees[\\/].+/.exec(path);
    if (nested?.[1]) return trimPath(nested[1]);
    const sibling = /^(.*[\\/])?([^\\/]+)\.worktrees[\\/].+/.exec(path);
    if (sibling?.[2]) {
      const parent = `${sibling[1] ?? ""}${sibling[2]}`;
      const trimmed = trimPath(parent);
      if (trimmed) return trimmed;
    }
  }
  return undefined;
}

/**
 * 按检出归组（SIGO-198，规则取自 Herdr App 的 `ordered()`）：先按现有顺序放非关联 Space，
 * 每个仓库第一个主检出 Space 后面紧跟该仓库的关联工作树 Space；关联 Space 移出原位。
 * 没有主检出 Space 的仓库不缩进，关联 Space 留在顶层。原有的相对顺序都不变，写回时能收敛。
 *
 * 仓库投影为空但路径落在 `.worktrees` 下时，按父子路径归到已有主 Space 下；这是给已删 worktree
 * 的展示兜底，不补分支数据（SIGO-195）。找不到父 Space 时仍留在顶层。
 */
export function groupSpaces(rows: readonly ComputerSpace[]): ComputerSpace[] {
  const entries = rows.map((row) => {
    const own = row.repository?.path ?? row.folder;
    const ownKey = own && trimPath(own) ? pathKey(row, own) : undefined;
    return {
      row,
      repo: repositoryKey(row),
      parentKey: row.worktreeParent ? pathKey(row, row.worktreeParent) : undefined,
      ownKey,
    };
  });
  // 主 Space 的路径别名：有仓库时用仓库身份，否则用自身路径分组；关联/兜底子行不能当父。
  const aliases = new Map<string, string>();
  for (const { row, repo, parentKey, ownKey } of entries) {
    if (parentKey) continue;
    if (repo) {
      if (!row.repository?.linked && row.repository?.path)
        aliases.set(pathKey(row, row.repository.path), repo);
    } else if (ownKey) {
      aliases.set(ownKey, ownKey);
    }
  }
  const grouped = entries.map((entry) => {
    const group = entry.repo ?? (entry.parentKey ? aliases.get(entry.parentKey) : entry.ownKey);
    const child = entry.repo
      ? Boolean(entry.row.repository?.linked)
      : Boolean(entry.parentKey && group);
    return {
      row: entry.row,
      repo: entry.repo,
      parentKey: entry.parentKey,
      ownKey: entry.ownKey,
      group,
      child,
    };
  });
  const mains = new Set(grouped.flatMap(({ group, child }) => (group && !child ? [group] : [])));
  const nested = ({ group, child }: { group: string | undefined; child: boolean }): boolean =>
    Boolean(child && group && mains.has(group));
  const placed = new Set<string>();
  const out: ComputerSpace[] = [];
  for (const entry of grouped) {
    if (nested(entry)) continue;
    out.push({ ...entry.row, nested: false });
    const { group, child } = entry;
    if (!group || child || placed.has(group)) continue;
    placed.add(group);
    for (const kid of grouped.filter((candidate) => nested(candidate) && candidate.group === group))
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
  const rows = unique.flatMap(({ core, index: coreIndex }) => {
    const view = layouts[coreIndex];
    return groupSpaces(
      (view?.value?.spaces ?? []).map((space, index) => {
        const repository = spaceRepository(view?.repositories?.[space.id]);
        const folder =
          typeof space.folder === "string" && space.folder.trim() ? space.folder : undefined;
        // 只按首终端当前落点归组：folder 是创建时的目录，终端已经离开时不能拿它冒充现在的位置。
        // 旧版 Companion 没有 places 时才退回 folder。
        const place = view?.places?.[space.id];
        const worktreeParent = repository ? undefined : inferWorktreeParent(place || folder);
        const row: ComputerSpace = {
          coreId: core.coreId,
          spaceId: space.id,
          name: spaceName(space, index, view ?? {}),
          core: undefined,
          machine: core.machine
            ? {
                name: core.machine.name,
                state: core.machine.state,
                ...(core.machine.rawState !== undefined && { rawState: core.machine.rawState }),
                since: core.machine.since,
                why: core.machine.why,
                ...(core.machine.expectedId !== undefined && {
                  expectedId: core.machine.expectedId,
                }),
                ...(core.machine.actualId !== undefined && { actualId: core.machine.actualId }),
              }
            : undefined,
          repository,
          folder,
          nested: false,
        };
        if (worktreeParent) row.worktreeParent = worktreeParent;
        return row;
      }),
    );
  });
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

/** Connection status label for an `hc machine` target; directory and layout refresh automatically on reconnect. */
export function machineStatusText(
  machine: Pick<SpaceMachine, "state" | "rawState" | "since">,
  now: number = Date.now(),
): string {
  if (machine.state === "identity_mismatch") return "Identity changed";
  if (machine.rawState === "needs_login" || machine.state === "needs_login") return "Sign in again";
  switch (machine.state) {
    case "connected":
      return "Online";
    case "connecting":
    case "reconnecting":
      return "Reconnecting…";
    default: {
      if (!machine.since) return "Disconnected";
      const minutes = Math.max(1, Math.floor((now - machine.since) / 60_000));
      return `Disconnected ${minutes} min`;
    }
  }
}
