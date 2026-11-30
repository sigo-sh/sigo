import type { TerminalDirectory } from "@sigo/terminals/contract";

export interface SpaceSelection {
  coreId: string;
  spaceId: string;
}

/**
 * 地址里没选 Space 时的默认项：第一个 core 在归组后顺序里的第一个 Space。
 * 侧栏高亮和主区都用这一份，不再一边用归组顺序、一边用文档原始顺序（SIGO-195 review A7）。
 */
export function defaultSpaceSelection(
  rows: readonly SpaceSelection[],
  coreId: string | undefined,
): SpaceSelection | undefined {
  if (!coreId) return undefined;
  const row = rows.find((row) => row.coreId === coreId);
  return row ? { coreId: row.coreId, spaceId: row.spaceId } : undefined;
}

/**
 * 地址里选的空间按这台电脑的目录和那个 core 的布局解析：
 * - 没选，或目录、布局还没读到：原样返回（读到前侧栏和主区都还没有可选的空间）；
 * - core 不在目录里，或空间不在那个 core 的布局里：`invalid`，按没选处理（主区与侧栏一起回到第一个空间），
 *   调用方把 search 里的无效值换掉。
 * 侧栏的选中高亮和主区的 Workspace 用同一份结果，不会一边回落、一边还认地址里的值。
 */
export function resolveSpaceSelection(
  requested: SpaceSelection | undefined,
  directory: TerminalDirectory | undefined,
  /** 所选 core 布局里的空间 id；布局还没读到（或正在重读）时为 undefined。 */
  spaceIds: readonly string[] | undefined,
): { space: SpaceSelection | undefined; invalid: boolean } {
  if (!requested || !directory) return { space: requested, invalid: false };
  if (!directory.cores.some(({ coreId }) => coreId === requested.coreId))
    return { space: undefined, invalid: true };
  if (!spaceIds) return { space: requested, invalid: false };
  return spaceIds.includes(requested.spaceId)
    ? { space: requested, invalid: false }
    : { space: undefined, invalid: true };
}
