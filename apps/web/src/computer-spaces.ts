import type { LayoutSnapshot } from "@sigo/layout/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";

// 侧栏 Spaces 按电脑分组（路线文档「电脑与 core」）：一台电脑上多个 core 的 Space 合并成一组，
// core 是实现细节；只有不同 core 里出现同名 Space 时才在名字后附 core 展示名，任何时候都不露 coreId。

export interface ComputerSpace {
  coreId: string;
  spaceId: string;
  /** Space 名；布局里没起名时按所在 core 内的序号补「Space N」。 */
  name: string;
  /** 同名 Space 出现在别的 core 里时附上的 core 展示名，否则为空。 */
  core: string | undefined;
}

type Core = TerminalDirectory["cores"][number];

/** 合并各 core 的布局为一组 Space 行，按 core 在目录里的顺序、再按布局里的顺序排列。 */
export function computerSpaces(
  cores: readonly Core[],
  layouts: readonly (LayoutSnapshot | undefined)[],
): ComputerSpace[] {
  const rows = cores.flatMap(({ coreId, name: coreName }, coreIndex) =>
    (layouts[coreIndex]?.value?.spaces ?? []).map(({ id, name }, index) => ({
      coreId,
      coreName: coreName || `core ${coreIndex + 1}`,
      spaceId: id,
      name: name?.trim() || `Space ${index + 1}`,
    })),
  );
  const coresByName = new Map<string, Set<string>>();
  for (const { name, coreId } of rows)
    coresByName.set(name, (coresByName.get(name) ?? new Set()).add(coreId));
  return rows.map(({ coreId, coreName, spaceId, name }) => ({
    coreId,
    spaceId,
    name,
    core: (coresByName.get(name)?.size ?? 0) > 1 ? coreName : undefined,
  }));
}
