import type { ComputerSpace, LayoutView } from "@sigo/layout/client";
import { computerSpaces, machineStatusText } from "@sigo/layout/client";
import { nodeTerminals } from "@sigo/layout/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { Callout, Card, EmptyState, FormScrollView, Icon, SkeletonList } from "../ui/index.ts";
import { layoutSpace, spaceCards, spaceCounts } from "./space-views.ts";
import { TerminalTile } from "./terminal-tile.tsx";

// 手机 Spaces 的列表（SIGO-201，IOSSpaces）：只列共享布局里的真实 Space，
// 关联工作树 Space 缩进在仓库第一个主检出 Space 下；点开 Space 进详情看标签和窗格。
// 手机只浏览和接续：这里没有新建、改名、删除或排序，也不写布局。

export function SpaceList({
  directory,
  layouts,
  loading,
  failed,
  reconnecting = false,
  onRetry,
  approvals,
  onOpenSpace,
}: {
  directory: TerminalDirectory;
  /** 与 directory.cores 同序的布局。 */
  layouts: (LayoutView | undefined)[];
  loading: boolean;
  failed: boolean;
  /** 电脑目录重读失败：断线期间保留上次的列表并说明正在重连。 */
  reconnecting?: boolean;
  onRetry: () => void;
  approvals?: ReactNode;
  onOpenSpace: (space: { coreId: string; spaceId: string }) => void;
}) {
  const coreIds = directory.cores.map(({ coreId }) => coreId);
  const layoutByCore = new Map(coreIds.map((coreId, index) => [coreId, layouts[index]]));
  const spaces = computerSpaces(directory.cores, layouts);
  const cards = spaceCards(spaces);
  const machines = directory.cores.flatMap(({ machine }) => (machine ? [machine] : []));
  const emptyMachines = directory.cores.filter(
    (core) =>
      core.machine?.state === "connected" &&
      Boolean(layoutByCore.get(core.coreId)) &&
      !spaces.some((space) => space.coreId === core.coreId),
  );
  return (
    <FormScrollView
      className="bg-surface-grouped"
      contentContainerClassName="p-4 gap-6"
      testID="space-list"
    >
      {approvals}
      {reconnecting && (
        <Callout tone="neutral" testID="computer-reconnecting">
          电脑连接中断，正在重连。恢复后会自动更新 Space 和终端。
        </Callout>
      )}
      {failed && (
        <Callout tone="neutral" action={{ label: "重试", onPress: onRetry }} testID="layout-retry">
          布局暂时读不到，正在重连。恢复后会自动显示最新布局。
        </Callout>
      )}
      {loading && cards.length === 0 && (
        <SkeletonList
          count={3}
          accessibilityLabel="正在读取 Space"
          itemClassName="h-[52px] w-full rounded-card"
          className="gap-2"
        />
      )}
      {machines.map((machine) =>
        machine.state === "connected" ? null : (
          <View
            key={`${machine.id}:${machine.state}`}
            className="flex-row items-center gap-2 px-1"
            testID={`space-machine-${machine.name}`}
          >
            <View className="h-[7px] w-[7px] rounded-full bg-fg-subtle" />
            <Text className="text-label text-fg-subtle" numberOfLines={1}>
              {machine.name} · {machineStatusText(machine)}
            </Text>
          </View>
        ),
      )}
      {emptyMachines.map((core) => (
        <View
          key={core.coreId}
          className="flex-row items-center gap-2 px-1"
          testID={`space-machine-empty-${core.machine?.name ?? core.coreId}`}
        >
          <View className="h-[7px] w-[7px] rounded-full bg-status-done" />
          <Text className="text-label text-fg-subtle" numberOfLines={1}>
            {core.machine?.name} · 在线 · 还没有 Space
          </Text>
        </View>
      ))}
      {cards.length > 0 && (
        <View className="gap-2">
          {directory.name && (
            <Text className="px-1 text-label font-semibold uppercase tracking-wide text-fg-subtle">
              {directory.name}
            </Text>
          )}
          {cards.map(({ space, worktrees }) => (
            <SpaceCard
              key={`${space.coreId}/${space.spaceId}`}
              space={space}
              worktrees={worktrees}
              layoutByCore={layoutByCore}
              onOpenSpace={onOpenSpace}
            />
          ))}
        </View>
      )}
      {!loading && !failed && cards.length === 0 && emptyMachines.length === 0 && (
        <EmptyState
          icon="browsers-outline"
          title="还没有 Space"
          text="在电脑上打开的 Space 会出现在这里。"
        />
      )}
    </FormScrollView>
  );
}

function SpaceCard({
  space,
  worktrees,
  layoutByCore,
  onOpenSpace,
}: {
  space: ComputerSpace;
  worktrees: readonly ComputerSpace[];
  layoutByCore: ReadonlyMap<string, LayoutView | undefined>;
  onOpenSpace: (space: { coreId: string; spaceId: string }) => void;
}) {
  return (
    <Card pad="none" radius="grouped" className="overflow-hidden">
      <SpaceRow
        space={space}
        layout={layoutByCore.get(space.coreId)}
        onPress={() => onOpenSpace(space)}
      />
      {worktrees.map((worktree) => (
        <SpaceRow
          key={`${worktree.coreId}/${worktree.spaceId}`}
          space={worktree}
          layout={layoutByCore.get(worktree.coreId)}
          nested
          onPress={() => onOpenSpace(worktree)}
        />
      ))}
    </Card>
  );
}

function SpaceRow({
  space,
  layout,
  nested = false,
  onPress,
}: {
  space: ComputerSpace;
  layout: LayoutView | undefined;
  nested?: boolean;
  onPress: () => void;
}) {
  const colors = useThemeColors();
  const counts = spaceCounts(layout, space.spaceId);
  const branch = space.repository?.branch;
  const meta = [
    space.machine?.name,
    space.core,
    branch,
    counts.tabs > 0 ? `${counts.tabs} 个标签` : undefined,
  ].filter(Boolean);
  return (
    <Pressable
      onPress={onPress}
      testID={`space-row-${space.coreId}-${space.spaceId}`}
      accessibilityRole="button"
      accessibilityLabel={`${space.name}${branch ? `，${branch}` : ""}${nested ? "，关联工作树" : ""}`}
      style={[
        styles.row,
        nested && styles.nestedRow,
        nested && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineHair },
      ]}
    >
      {nested ? (
        <View style={styles.nestedIcon}>
          <Icon name="layers-outline" size={14} color={colors.fgSubtle} />
        </View>
      ) : (
        <TerminalTile label={space.name} />
      )}
      <View className="min-w-0 flex-1">
        <Text
          className={`text-body ${nested ? "text-fg" : "font-semibold text-fg"}`}
          numberOfLines={1}
        >
          {space.name}
        </Text>
        {meta.length > 0 && (
          <Text className="mt-0.5 text-label text-fg-subtle" numberOfLines={1}>
            {meta.join(" · ")}
          </Text>
        )}
      </View>
      {space.repository?.behind !== undefined && (
        <Text className="font-mono text-label text-status-attention">
          ↓{space.repository.behind}
        </Text>
      )}
      {counts.tabs > 0 && <TabMap layout={layout} spaceId={space.spaceId} />}
      <Icon name="chevron-forward" size={17} color={colors.fgSubtle} />
    </Pressable>
  );
}

/** 标签的窗格小地图：每个标签一格，格子数按窗格数；只是布局摘要，点整行进详情。 */
function TabMap({ layout, spaceId }: { layout: LayoutView | undefined; spaceId: string }) {
  const colors = useThemeColors();
  const space = layoutSpace(layout, spaceId);
  const tabs = space?.tabs.slice(0, 3) ?? [];
  return (
    <View
      accessible={false}
      style={styles.tabMap}
      accessibilityLabel={`${space?.tabs.length ?? 0} 个标签`}
    >
      {tabs.map((tab) => {
        const panes = Math.min(4, Math.max(1, nodeTerminals(tab.root).length));
        return (
          <View key={tab.id} style={[styles.tabMapItem, { borderColor: colors.lineHair }]}>
            {Array.from({ length: panes }, (_, index) => (
              <View
                key={index}
                style={[styles.tabMapCell, { backgroundColor: colors.fillStrong }]}
              />
            ))}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
  },
  nestedRow: { paddingLeft: 44 },
  nestedIcon: { width: 30, alignItems: "center" },
  tabMap: { flexDirection: "row", gap: 4 },
  tabMapItem: {
    width: 18,
    height: 15,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 3,
    padding: 2,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 1,
  },
  tabMapCell: { width: 5, height: 4, borderRadius: 1 },
});
