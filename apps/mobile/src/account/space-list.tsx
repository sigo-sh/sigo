import type { ComputerSpace, LayoutView } from "@sigo/layout/client";
import { computerSpaces, machineStatusText } from "@sigo/layout/client";
import { nodeTerminals } from "@sigo/layout/contract";
import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { ComputerConnectionBanner } from "../environment/connection-scope.ts";
import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import type { TerminalPlace } from "../terminal-link.ts";
import {
  Callout,
  Card,
  EmptyState,
  FormScrollView,
  Icon,
  SettingsGroup,
  SettingsRow,
  SkeletonList,
} from "../ui/index.ts";
import {
  emptyMachineCores,
  layoutSpace,
  spaceCards,
  spaceCounts,
  terminalLabel,
  terminalPlaceOf,
  unplacedTerminals,
} from "./space-views.ts";
import { TerminalTile } from "./terminal-tile.tsx";

// 手机 Spaces 的列表（SIGO-201，IOSSpaces）：只列共享布局里的真实 Space，
// 关联工作树 Space 缩进在仓库第一个主检出 Space 下；点开 Space 进详情看标签和窗格。
// 手机只浏览和接续：这里没有新建、改名、删除或排序，也不写布局。

export function SpaceList({
  directory,
  layouts,
  loading,
  failed,
  failedCoreIds,
  banner,
  reconnecting = false,
  notice,
  onRetry,
  approvals,
  onOpenSpace,
  onOpenTerminal,
}: {
  directory: TerminalDirectory;
  /** 与 directory.cores 同序的布局。 */
  layouts: (LayoutView | undefined)[];
  loading: boolean;
  failed: boolean;
  /** 读取失败的 core：机器目标用它更新自己的状态行，不触发全局失败条（reviewer N2）。 */
  failedCoreIds: ReadonlySet<string>;
  /** 环境级四范围连接与目录新鲜度横幅（区分环境传输中断、本机 core 失联、目录滞后）。 */
  banner?: ComputerConnectionBanner | undefined;
  /** 电脑目录重读失败：断线期间保留上次的列表并说明正在重连。 */
  reconnecting?: boolean;
  /** 打开着的 Space 被另一端关掉后的短暂提示（reviewer N1）。 */
  notice?: string | undefined;
  onRetry: () => void;
  approvals?: ReactNode;
  onOpenSpace: (space: { coreId: string; spaceId: string }) => void;
  onOpenTerminal: (reference: TerminalReference, title: string, place?: TerminalPlace) => void;
}) {
  const coreIds = directory.cores.map(({ coreId }) => coreId);
  const layoutByCore = new Map(coreIds.map((coreId, index) => [coreId, layouts[index]]));
  const spaces = computerSpaces(directory.cores, layouts);
  const cards = spaceCards(spaces);
  const unplaced = unplacedTerminals(directory, layouts);
  const emptyMachines = emptyMachineCores(directory, layouts, spaces, failedCoreIds);
  return (
    <FormScrollView
      className="bg-surface-grouped"
      contentContainerClassName="p-4 gap-6"
      testID="space-list"
    >
      {approvals}
      {notice && (
        <Callout tone="neutral" testID="space-closed-notice">
          {notice}
        </Callout>
      )}
      {banner ? (
        <Callout
          tone={banner.tone}
          alert={banner.scope === "transport" || banner.scope === "local_core"}
          testID={`computer-banner-${banner.scope}`}
        >
          {`${banner.title}. ${banner.detail}`}
        </Callout>
      ) : (
        reconnecting && (
          <Callout tone="neutral" testID="computer-reconnecting">
            Connection to computer lost, reconnecting. Spaces and terminals will update
            automatically once restored.
          </Callout>
        )
      )}
      {failed && banner?.scope !== "transport" && banner?.scope !== "local_core" && (
        <Callout tone="neutral" action={{ label: "Retry", onPress: onRetry }} testID="layout-retry">
          Could not load layout, reconnecting. The latest layout will appear once restored.
        </Callout>
      )}
      {loading && cards.length === 0 && (
        <SkeletonList
          count={3}
          accessibilityLabel="Loading Spaces"
          itemClassName="h-[52px] w-full rounded-card"
          className="gap-2"
        />
      )}
      {directory.cores.map(({ coreId, machine }) => {
        if (!machine) return null;
        const layoutFailed = failedCoreIds.has(coreId);
        if (machine.state === "connected" && !layoutFailed) return null;
        return (
          <View
            key={coreId}
            className="flex-row items-center gap-2 px-1"
            testID={`space-machine-${machine.name}`}
          >
            <View className="h-[7px] w-[7px] rounded-full bg-fg-subtle" />
            <Text className="text-label text-fg-subtle" numberOfLines={2}>
              {machine.name} ·{" "}
              {machine.state === "connected"
                ? "Could not load layout, reconnecting"
                : machine.state === "identity_mismatch"
                  ? "Identity changed · Isolated without affecting this computer or other remote machines"
                  : machineStatusText(machine)}
            </Text>
          </View>
        );
      })}
      {emptyMachines.map((core) => (
        <View
          key={core.coreId}
          className="flex-row items-center gap-2 px-1"
          testID={`space-machine-empty-${core.machine?.name ?? core.coreId}`}
        >
          <View className="h-[7px] w-[7px] rounded-full bg-status-done" />
          <Text className="text-label text-fg-subtle" numberOfLines={1}>
            {core.machine?.name} · Online · No Spaces yet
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
      {unplaced.length > 0 && (
        <SettingsGroup caption="Terminals not in a Space">
          {unplaced.map(({ coreId, coreName, terminal }) => {
            const label = terminalLabel(terminal);
            return (
              <SettingsRow
                key={`${coreId}/${terminal.address}`}
                label={label}
                sub={`${coreName} · ${terminal.address} · Running`}
                leading={<TerminalTile label={label} />}
                chevron
                accessibilityRole="button"
                testID={`unplaced-terminal-${coreId}-${terminal.address}`}
                onPress={() =>
                  onOpenTerminal(
                    {
                      environmentId: directory.environmentId,
                      coreId,
                      address: terminal.address,
                    },
                    label,
                    terminalPlaceOf(terminal, directory.name),
                  )
                }
              />
            );
          })}
        </SettingsGroup>
      )}
      {!loading &&
        !failed &&
        cards.length === 0 &&
        unplaced.length === 0 &&
        emptyMachines.length === 0 && (
          <EmptyState
            icon="browsers-outline"
            title="No Spaces yet"
            text="Spaces opened on your computer will appear here."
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
    counts.tabs > 0 ? (counts.tabs === 1 ? "1 tab" : `${counts.tabs} tabs`) : undefined,
  ].filter(Boolean);
  return (
    <Pressable
      onPress={onPress}
      testID={`space-row-${space.coreId}-${space.spaceId}`}
      accessibilityRole="button"
      accessibilityLabel={`${space.name}${branch ? `, ${branch}` : ""}${nested ? ", linked worktree" : ""}`}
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
    <View style={styles.tabMap}>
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
