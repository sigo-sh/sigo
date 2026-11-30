// Gallery：组合件——提示、加载 / 空 / 错误态、列表行、设置分组、底部动作。
import { useState } from "react";
import { Text, View } from "react-native";

import {
  ActionCard,
  BottomActionBar,
  Button,
  Callout,
  DegradedNotice,
  EmptyState,
  ErrorCard,
  HoldButton,
  ListItem,
  ListSectionHeader,
  LoadingPanel,
  LoadMoreButton,
  RetryRow,
  SettingsGroup,
  SettingsRow,
  SkeletonList,
  SpaceTile,
  StatePanel,
  StatusDot,
  SummaryCard,
  Tag,
  Toggle,
  UnreadTitle,
} from "../../../ui/index.ts";
import {
  MENU_OPTIONS,
  noop,
  REQUEST_TEXT,
  SPACE,
  SPACE_NAMES,
  type MenuValue,
} from "../fixtures.ts";
import type { GalleryEntry } from "../gallery-types.ts";

const CALLOUT_TONES = ["destructive", "warning", "accent", "neutral"] as const;

function SettingsDemo() {
  const [push, setPush] = useState(true);
  const [sort, setSort] = useState<MenuValue>("recent");
  return (
    <SettingsGroup title="通知" footer="设置只保存在本设备。">
      <SettingsRow
        label="推送提醒"
        sub="有终端等你处理时提醒"
        control={<Toggle on={push} onChange={setPush} accessibilityLabel="推送提醒" />}
      />
      <SettingsRow
        label="排序"
        menu={{
          title: "排序",
          options: MENU_OPTIONS,
          value: sort,
          onSelect: setSort,
          testID: "gallery-settings-menu",
        }}
      />
      <SettingsRow label="服务地址" value="relay.example.com" chevron dot onPress={noop} />
      <SettingsRow label="退出登录" destructive onPress={noop} last />
    </SettingsGroup>
  );
}

export const patternFeedbackEntries: readonly GalleryEntry[] = [
  {
    component: "Callout",
    states: [
      ...CALLOUT_TONES.map((tone) => ({
        label: `tone=${tone}`,
        render: () => (
          <Callout tone={tone} title="电脑离线">
            重新连上后会自动恢复终端。
          </Callout>
        ),
      })),
      {
        label: "动作 + 关闭 + size=sm",
        render: () => (
          <Callout
            tone="accent"
            size="sm"
            action={{ label: "重试", onPress: noop }}
            onDismiss={noop}
            dismissLabel="关闭"
          >
            有 1 条请求等你处理。
          </Callout>
        ),
      },
    ],
  },
  {
    component: "StatePanel",
    states: [
      {
        label: "neutral",
        render: () => <StatePanel testID="gallery-state" message="还没有打开的终端。" />,
      },
      {
        label: "destructive + 重试",
        render: () => (
          <StatePanel
            testID="gallery-state-error"
            tone="destructive"
            title="连不上电脑"
            message="检查电脑是否在线。"
            onRetry={noop}
            size="sm"
          />
        ),
      },
    ],
  },
  {
    component: "ErrorCard",
    states: [
      {
        label: "variant=card",
        render: () => (
          <ErrorCard
            testID="gallery-error-card"
            variant="card"
            message="加载失败"
            hint="网络已断开。"
            onRetry={noop}
          />
        ),
      },
      {
        label: "variant=plain，重试中",
        render: () => (
          <ErrorCard
            testID="gallery-error-plain"
            variant="plain"
            message="加载失败"
            onRetry={noop}
            isRetrying
          />
        ),
      },
    ],
  },
  {
    component: "DegradedNotice",
    states: [
      {
        label: "无重试",
        render: () => (
          <DegradedNotice testID="gallery-degraded" message="中继较慢，画面可能延迟。" />
        ),
      },
      {
        label: "可重试",
        render: () => (
          <DegradedNotice
            testID="gallery-degraded-retry"
            message="部分数据没加载出来。"
            onRetry={noop}
            retryLabel="重试"
          />
        ),
      },
    ],
  },
  {
    component: "RetryRow",
    states: [
      { label: "默认", render: () => <RetryRow onRetry={noop} /> },
      { label: "重试中", render: () => <RetryRow onRetry={noop} isRetrying /> },
    ],
  },
  {
    component: "LoadingPanel",
    states: [{ label: "带文案", render: () => <LoadingPanel label="正在打开终端…" /> }],
  },
  {
    component: "EmptyState",
    states: [
      {
        label: "无动作",
        render: () => <EmptyState icon="file-tray-outline" text="没有等你处理的事。" />,
      },
      {
        label: "标题 + 动作",
        render: () => (
          <EmptyState
            icon="laptop-outline"
            title="还没有电脑"
            text="在电脑上登录同一账号后，这里会出现它。"
            action={{ label: "了解怎么连接", onPress: noop }}
          />
        ),
      },
    ],
  },
  {
    component: "SkeletonList",
    states: [
      {
        label: "itemClassName × 3",
        render: () => (
          <SkeletonList
            count={3}
            accessibilityLabel="加载中"
            itemClassName="h-[58px] w-full rounded-card"
          />
        ),
      },
    ],
  },
  {
    component: "LoadMoreButton",
    states: [{ label: "剩余 12", render: () => <LoadMoreButton remaining={12} onPress={noop} /> }],
  },
  {
    component: "SettingsGroup",
    states: [{ label: "分组 + 页脚", render: () => <SettingsDemo /> }],
  },
  {
    component: "SettingsRow",
    states: [
      {
        label: "值 / 箭头 / 危险",
        render: () => (
          <View>
            <SettingsRow label="字体大小" value="14" chevron onPress={noop} />
            <SettingsRow label="删除设备" destructive onPress={noop} last />
          </View>
        ),
      },
    ],
  },
  {
    component: "ActionCard",
    states: [
      {
        label: "可用 / 禁用",
        render: () => (
          <View className="gap-2">
            <ActionCard
              eyebrow="下一步"
              title="添加这台手机"
              action="开始"
              icon="phone-portrait-outline"
              disabled={false}
              onPress={noop}
            />
            <ActionCard
              eyebrow="需要电脑在线"
              title="新建终端"
              action="新建"
              icon="add"
              disabled
              onPress={noop}
            />
          </View>
        ),
      },
    ],
  },
  {
    component: "ListItem",
    states: [
      {
        label: "默认 / selected / dimmed",
        render: () => (
          <View>
            <ListItem leading={<SpaceTile letter="H" tone={1} />} onPress={noop}>
              <Text className="text-body text-fg">{SPACE_NAMES[0]}</Text>
            </ListItem>
            <ListItem leading={<SpaceTile letter="S" tone={2} />} selected onPress={noop}>
              <Text className="text-body text-fg">{SPACE_NAMES[1]}</Text>
            </ListItem>
            <ListItem leading={<SpaceTile letter="R" tone={3} />} dimmed onPress={noop}>
              <Text className="text-body text-fg">{SPACE_NAMES[2]}</Text>
            </ListItem>
          </View>
        ),
      },
    ],
  },
  {
    component: "ListSectionHeader",
    states: [{ label: "带计数", render: () => <ListSectionHeader label="等你处理" count={2} /> }],
  },
  {
    component: "SummaryCard",
    states: [
      {
        label: "等你处理 + 卡内回复按键",
        render: () => (
          <SummaryCard
            leading={<SpaceTile letter="H" tone={1} />}
            attention
            title={
              <UnreadTitle unread numberOfLines={1} className="min-w-0 flex-1 text-title">
                {SPACE}
              </UnreadTitle>
            }
            status={<StatusDot status="attention" />}
            time="4 分钟"
            request={REQUEST_TEXT}
            tag={<Tag tone="warning">要权限</Tag>}
            meta="sigo · MacBook Pro"
            onPress={noop}
            accessibilityLabel={`${SPACE}，等你处理`}
            footer={
              <View className="flex-row gap-2">
                {["1", "2", "3", "⏎", "esc"].map((key) => (
                  <View
                    key={key}
                    className="h-11 flex-1 items-center justify-center rounded-xl bg-fill-key"
                  >
                    <Text className="font-mono text-body text-fg">{key}</Text>
                  </View>
                ))}
              </View>
            }
          />
        ),
      },
      {
        label: "进行中",
        render: () => (
          <SummaryCard
            leading={<SpaceTile letter="E" tone={2} />}
            title={
              <UnreadTitle unread={false} numberOfLines={1} className="min-w-0 flex-1 text-title">
                {SPACE_NAMES[1]}
              </UnreadTitle>
            }
            status={<StatusDot status="active" />}
            time="6 分钟"
            request="正在看 src/auth/session.ts 的过期判断，已经发现 2 处可疑写法。"
            meta="edgex-web · MacBook Pro"
            onPress={noop}
            accessibilityLabel={`${SPACE_NAMES[1]}，进行中`}
          />
        ),
      },
      {
        label: "选中 / 离线",
        render: () => (
          <View>
            <SummaryCard
              selected
              leading={<SpaceTile letter="S" tone={3} />}
              title={
                <UnreadTitle unread={false} numberOfLines={1} className="min-w-0 flex-1 text-title">
                  {SPACE_NAMES[2]}
                </UnreadTitle>
              }
              status={<StatusDot status="done" />}
              time="昨天"
              request={null}
              meta="vps-tokyo"
              onPress={noop}
              accessibilityLabel={`${SPACE_NAMES[2]}，已完成`}
            />
            <SummaryCard
              dimmed
              disabled
              leading={<SpaceTile letter="R" tone={4} />}
              title={
                <UnreadTitle unread={false} numberOfLines={1} className="min-w-0 flex-1 text-title">
                  {SPACE_NAMES[3]}
                </UnreadTitle>
              }
              status={<StatusDot status="idle" />}
              time=""
              request="离线前正在跑测试。"
              meta="MacBook Pro · 离线"
              onPress={noop}
              accessibilityLabel={`${SPACE_NAMES[3]}，空闲，离线`}
            />
          </View>
        ),
      },
    ],
  },
  {
    component: "BottomActionBar",
    states: (["split", "stack"] as const).map((variant) => ({
      label: `variant=${variant}`,
      render: () => (
        <BottomActionBar variant={variant}>
          <Button variant="secondary" onPress={noop}>
            稍后
          </Button>
          <Button onPress={noop}>批准</Button>
        </BottomActionBar>
      ),
    })),
  },
  {
    component: "HoldButton",
    states: [
      {
        label: "按住确认",
        render: () => (
          <HoldButton variant="destructive" onConfirm={noop}>
            按住删除
          </HoldButton>
        ),
      },
    ],
  },
];
