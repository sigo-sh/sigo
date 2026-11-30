type BareCore = { coreId: string };

// 新建 Space 的目标 core（SIGO-195 review A2）：侧栏组头 `+`、⌘K 和工作树入口共用同一条规则。
// 先看主区焦点终端所在的 core，再看侧栏选中的 Space，最后退回这台电脑的第一个 core。
// 这样从机器终端页按组头不会落到本机 core，cwd 也不会退回主目录。

export interface SpaceTargetFocus {
  environmentId: string;
  coreId: string;
}

/** 焦点终端和选中 Space 只在这台电脑上时才参与；都不属于时用第一个 core。 */
export function resolveSpaceCore({
  cores,
  focusedCoreId,
  selectedCoreId,
}: {
  cores: readonly BareCore[];
  focusedCoreId?: string | undefined;
  selectedCoreId?: string | undefined;
}): string | undefined {
  const ids = new Set(cores.map(({ coreId }) => coreId));
  if (focusedCoreId && ids.has(focusedCoreId)) return focusedCoreId;
  if (selectedCoreId && ids.has(selectedCoreId)) return selectedCoreId;
  return cores[0]?.coreId;
}

/** 焦点和选中项都带环境；换到别的电脑时忽略。 */
export function spaceTargetCore({
  directory,
  focus,
  selected,
}: {
  directory: { environmentId: string; cores: readonly BareCore[] } | undefined;
  focus?: SpaceTargetFocus | undefined;
  selected?: SpaceTargetFocus | undefined;
}): string | undefined {
  if (!directory) return undefined;
  return resolveSpaceCore({
    cores: directory.cores,
    focusedCoreId: focus?.environmentId === directory.environmentId ? focus.coreId : undefined,
    selectedCoreId:
      selected?.environmentId === directory.environmentId ? selected.coreId : undefined,
  });
}
