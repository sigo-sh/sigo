import type { RepositoryProjection, RepositoryWorktree } from "@sigo/environment/contract";
import { spaceDisplayName } from "@sigo/layout/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";

import type { LayoutView } from "./layout-api.ts";

// 侧栏 Spaces 按电脑分组（路线文档「电脑与 core」）：一台电脑上多个 core 的 Space 合并成一组，
// core 是实现细节；只有不同 core 里出现同名 Space 时才在名字后附 core 展示名，任何时候都不露 coreId。

export interface ComputerSpace {
  coreId: string;
  spaceId: string;
  /** Space 名；布局里没起名时按所在 core 内的序号补「Space N」。 */
  name: string;
  /** 同名 Space 出现在别的 core 里时附上的 core 展示名，否则为空。 */
  core: string | undefined;
  /** Space 所在仓库的摘要（MainCards 画板 Space 行）；环境没算出仓库时为空，只显示名字。 */
  repository?: SpaceRepository | undefined;
}

export interface SpaceRepository {
  /** 主工作树当前分支；分离 HEAD 时是短提交号。 */
  branch: string;
  /** 「main」或「main · 2 个 worktree」；非当前 Space 行用整串。 */
  label: string;
  /** 落后上游的提交数，大于 0 才有。 */
  behind: number | undefined;
  /** `git worktree list` 的全部工作树，主工作树在第一个。 */
  worktrees: RepositoryWorktree[];
}

/**
 * Space 行的仓库摘要：主工作树分支，多于一个工作树时附「N 个 worktree」，落后上游时给出 ↓N。
 * 当前 Space 展开 worktree 子行时只取 `branch`，把数量让给子行（MainCards 画板）。
 */
export function spaceRepository(projection: RepositoryProjection | undefined) {
  if (!projection) return undefined;
  const { branch, head, behind, worktrees } = projection;
  const current = branch ?? head ?? "";
  const parts = [current].filter(Boolean);
  if (worktrees.length > 1) parts.push(`${worktrees.length} 个 worktree`);
  return {
    branch: current,
    label: parts.join(" · "),
    behind: behind && behind > 0 ? behind : undefined,
    worktrees,
  } satisfies SpaceRepository;
}

type Core = TerminalDirectory["cores"][number];

/** 合并各 core 的布局为一组 Space 行，按 core 在目录里的顺序、再按布局里的顺序排列。 */
export function computerSpaces(
  cores: readonly Core[],
  layouts: readonly (LayoutView | undefined)[],
): ComputerSpace[] {
  const rows = cores.flatMap(({ coreId, name: coreName }, coreIndex) =>
    (layouts[coreIndex]?.value?.spaces ?? []).map((space, index) => ({
      coreId,
      coreName: coreName || `core ${coreIndex + 1}`,
      spaceId: space.id,
      name: spaceDisplayName(space, index),
      repository: spaceRepository(layouts[coreIndex]?.repositories?.[space.id]),
    })),
  );
  const coresByName = new Map<string, Set<string>>();
  for (const { name, coreId } of rows)
    coresByName.set(name, (coresByName.get(name) ?? new Set()).add(coreId));
  return rows.map(({ coreId, coreName, spaceId, name, repository }) => ({
    coreId,
    spaceId,
    name,
    core: (coresByName.get(name)?.size ?? 0) > 1 ? coreName : undefined,
    repository,
  }));
}
