import { spaceName, type LayoutView } from "@sigo/layout/client";
import { spaceOfTerminal } from "@sigo/layout/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";
import { useQueries } from "@tanstack/react-query";

import { computerClient } from "../environment/environment-api.ts";
import type { ComputerStatus } from "./computers.ts";
import { layoutQuery } from "./layout-api.ts";
import { layoutReadable } from "./layout-status.ts";
import { useWorkbench } from "./workbench-context.ts";

// 终端 → Space 映射（路线文档 F4）：一个终端地址只在一个 core 内唯一，
// 各 core 的布局合起来查；同一终端出现在多个 Space 的窗格里时取布局里的第一个。
// Inbox 行副标题用它，⌘K 和状态点汇总也可以复用同一份映射。

/** 映射的键：终端地址只在 core 内唯一，带上 coreId 才跨 core 不撞。 */
export function terminalSpaceKey(coreId: string, address: string) {
  return `${coreId}\u0000${address}`;
}

type CoreTerminals = { coreId: string; terminals: readonly { address: string }[] };

/** 各 core 的布局投影成「终端 → Space 展示名」；终端不在窗格里时不进映射。 */
export function terminalSpaceNames(
  cores: readonly CoreTerminals[],
  layouts: readonly (LayoutView | undefined)[],
): Map<string, string> {
  const names = new Map<string, string>();
  cores.forEach(({ coreId, terminals }, index) => {
    const view = layouts[index];
    if (!view?.value) return;
    const document = view.value;
    for (const { address } of terminals) {
      const space = spaceOfTerminal(document, address, (item, itemIndex) =>
        spaceName(item, itemIndex, view),
      );
      if (space) names.set(terminalSpaceKey(coreId, address), space.name);
    }
  });
  return names;
}

/**
 * 工作台里各电脑、各 core 的「终端 → Space 展示名」；沿用侧栏 Spaces 的布局查询缓存。
 * core id 由 core 自己生成，跨电脑也不重复，映射键不另带电脑。
 */
export function useTerminalSpaceNames(
  computers: readonly { directory: TerminalDirectory | undefined; status: ComputerStatus }[],
) {
  const cores = computers.flatMap(({ directory, status }) =>
    (directory?.cores ?? []).map((core) => ({
      environmentId: directory!.environmentId,
      core,
      // 离线电脑和断线机器不额外挂一份轮询（SIGO-195 review A5）。
      enabled: layoutReadable(status, core.machine),
    })),
  );
  const current = useWorkbench();
  const layouts = useQueries({
    queries: cores.map(({ environmentId, core, enabled }) =>
      layoutQuery(computerClient(current, environmentId), core.coreId, enabled),
    ),
  });
  return terminalSpaceNames(
    cores.map(({ core }) => core),
    layouts.map(({ data }) => data),
  );
}
