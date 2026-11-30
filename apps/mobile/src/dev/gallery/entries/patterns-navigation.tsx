// Gallery：组合件——表单字段、菜单、sheet 内容、页头与导航。
import { useState } from "react";
import { Text, View } from "react-native";

import {
  ActionMenu,
  BackButton,
  Button,
  ChoiceSheet,
  ContextMenu,
  Field,
  FilterHeader,
  Header,
  HomeTabBar,
  InfoSheet,
  Menu,
  SearchField,
  SheetHeader,
  SwipeTabs,
  TerminalKeyBar,
  TextareaField,
  TopAppBar,
} from "../../../ui/index.ts";
import {
  FILTER_OPTIONS,
  MENU_OPTIONS,
  noop,
  SPACE,
  type FilterValue,
  type MenuValue,
} from "../fixtures.ts";
import type { GalleryEntry } from "../gallery-types.ts";

function FieldDemo({ initial, secure }: { initial: string; secure?: boolean }) {
  const [value, setValue] = useState(initial);
  return (
    <Field
      label={secure === true ? "访问口令" : "服务地址"}
      value={value}
      onChangeText={setValue}
      onClear={() => setValue("")}
      {...(secure === true && { secure })}
    />
  );
}

function SearchFieldDemo({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return <SearchField value={value} onChangeText={setValue} placeholder="搜索终端" />;
}

function TextareaDemo({ variant }: { variant: "box" | "grouped" }) {
  const [value, setValue] = useState("先跑一遍 pnpm check。");
  return (
    <TextareaField
      label="快速回复"
      value={value}
      onChangeText={setValue}
      maxLength={200}
      variant={variant}
      footer="回复会直接写进终端。"
    />
  );
}

function MenuDemo() {
  const [value, setValue] = useState<MenuValue>("recent");
  return (
    <Menu
      title="排序"
      options={MENU_OPTIONS}
      value={value}
      onSelect={setValue}
      testID="gallery-menu"
    >
      <Button variant="secondary" size="small" rightIcon="chevron-down">
        排序
      </Button>
    </Menu>
  );
}

function ChoiceSheetDemo() {
  const [value, setValue] = useState<FilterValue>("attention");
  return (
    <ChoiceSheet
      title="筛选"
      options={[
        ...FILTER_OPTIONS,
        { value: "idle" as FilterValue, label: "清空筛选", tone: "destructive" as const },
      ]}
      value={value}
      onSelect={setValue}
      testID="gallery-choice-sheet"
    />
  );
}

function FilterHeaderDemo() {
  const [value, setValue] = useState<string>("all");
  return (
    <FilterHeader
      title="Inbox"
      filter={{
        label: "筛选",
        options: FILTER_OPTIONS,
        value,
        onSelect: setValue,
        testID: "gallery-filter",
      }}
      actions={[{ icon: "search", accessibilityLabel: "搜索", onPress: noop }]}
    />
  );
}

type TabKey = "inbox" | "spaces";

function HomeTabBarDemo() {
  const [selected, setSelected] = useState<TabKey>("inbox");
  return (
    <View className="h-[360px]">
      <HomeTabBar
        items={[
          {
            key: "inbox",
            label: "Inbox",
            icon: { sf: "tray.fill", md: "inbox" },
            badge: 3,
            badgeLabel: "3 个等你处理",
          },
          { key: "spaces", label: "Spaces", icon: { sf: "square.stack.fill", md: "view_agenda" } },
        ]}
        selected={selected}
        onSelect={setSelected}
        inbox={<Text className="p-4 text-body text-fg">Inbox · 原生玻璃标签栏 · 3 个等你处理</Text>}
        spaces={<Text className="p-4 text-body text-fg">Spaces · 原生标签页</Text>}
      />
    </View>
  );
}

function SwipeTabsDemo() {
  const [value, setValue] = useState<FilterValue>("all");
  return (
    <View className="h-[160px]">
      <SwipeTabs
        tabs={FILTER_OPTIONS.map((option) => ({
          value: option.value,
          label: option.label,
          render: () => (
            <View className="flex-1 items-center justify-center">
              <Text className="text-body text-fg-muted">{option.label}</Text>
            </View>
          ),
        }))}
        value={value}
        onChange={setValue}
      />
    </View>
  );
}

export const patternNavigationEntries: readonly GalleryEntry[] = [
  {
    component: "Field",
    states: [
      { label: "空", render: () => <FieldDemo initial="" /> },
      { label: "已填 + 清除", render: () => <FieldDemo initial="https://relay.example.com" /> },
      { label: "secure", render: () => <FieldDemo initial="gallery-secret" secure /> },
    ],
  },
  {
    component: "SearchField",
    states: [
      { label: "空", render: () => <SearchFieldDemo initial="" /> },
      { label: "有关键词", render: () => <SearchFieldDemo initial="herdbeat" /> },
    ],
  },
  {
    component: "TextareaField",
    states: [
      { label: "variant=box", render: () => <TextareaDemo variant="box" /> },
      { label: "variant=grouped", render: () => <TextareaDemo variant="grouped" /> },
    ],
  },
  {
    component: "ActionMenu",
    states: [
      {
        label: "点按展开",
        render: () => (
          <ActionMenu
            title="终端操作"
            actions={[
              { key: "rename", label: "重命名" },
              { key: "copy", label: "复制链接", systemImage: "doc.on.doc" },
              { key: "close", label: "关闭终端", tone: "destructive" },
            ]}
            onAction={noop}
            testID="gallery-action-menu"
          >
            <Button variant="secondary" size="small" leftIcon="ellipsis-horizontal">
              操作
            </Button>
          </ActionMenu>
        ),
      },
    ],
  },
  { component: "Menu", states: [{ label: "单选", render: () => <MenuDemo /> }] },
  {
    component: "ContextMenu",
    states: [
      {
        label: "长按展开",
        render: () => (
          <ContextMenu
            title={SPACE}
            actions={[
              { key: "open", label: "打开" },
              { key: "remove", label: "移除", tone: "destructive" },
            ]}
            onAction={noop}
            testID="gallery-context-menu"
          >
            <View className="rounded-card bg-surface-card p-4">
              <Text className="text-body text-fg">长按这张卡片</Text>
            </View>
          </ContextMenu>
        ),
      },
    ],
  },
  {
    component: "ChoiceSheet",
    states: [{ label: "内联渲染（选中 + 危险项）", render: () => <ChoiceSheetDemo /> }],
  },
  {
    component: "InfoSheet",
    states: [
      {
        label: "内联渲染",
        render: () => (
          <InfoSheet
            title="什么是中继"
            description="中继只转发端到端加密的数据，看不到终端内容。"
            onClose={noop}
          />
        ),
      },
    ],
  },
  {
    component: "SheetHeader",
    states: [
      { label: "标题 + 关闭", render: () => <SheetHeader title="添加电脑" close /> },
      {
        label: "返回 + 完成（禁用）",
        render: () => (
          <SheetHeader
            title="服务地址"
            onBack={noop}
            done={{ label: "完成", onPress: noop }}
            doneDisabled
          />
        ),
      },
      {
        label: "取消 + 完成",
        render: () => (
          <SheetHeader
            title="重命名"
            cancel={{ label: "取消", onPress: noop }}
            done={{ label: "完成", onPress: noop }}
          />
        ),
      },
    ],
  },
  {
    component: "BackButton",
    states: [{ label: "默认", render: () => <BackButton onPress={noop} /> }],
  },
  {
    component: "Header",
    states: [
      { label: "标题", render: () => <Header title="我的电脑" /> },
      {
        label: "large + 右侧图标",
        render: () => (
          <Header
            title="Inbox"
            large
            rightIcons={[{ name: "search", accessibilityLabel: "搜索", onPress: noop }]}
          />
        ),
      },
      {
        label: "返回 + 右侧文字 + 副标题",
        render: () => (
          <Header
            title={SPACE}
            left={<BackButton onPress={noop} />}
            rightLabel="完成"
            onRightLabelPress={noop}
            sub={<Text className="text-caption text-fg-muted">MacBook Pro · 在线</Text>}
            border
          />
        ),
      },
    ],
  },
  {
    component: "FilterHeader",
    states: [{ label: "筛选 + 动作", render: () => <FilterHeaderDemo /> }],
  },
  {
    component: "TopAppBar",
    states: [
      { label: "标题", render: () => <TopAppBar title="设置" /> },
      {
        label: "返回 + 动作",
        render: () => (
          <TopAppBar
            title={SPACE}
            onBack={noop}
            actions={[{ icon: "ellipsis-vertical", accessibilityLabel: "更多", onPress: noop }]}
          />
        ),
      },
    ],
  },
  { component: "HomeTabBar", states: [{ label: "带角标", render: () => <HomeTabBarDemo /> }] },
  { component: "SwipeTabs", states: [{ label: "四页横滑", render: () => <SwipeTabsDemo /> }] },
  {
    component: "TerminalKeyBar",
    states: [
      { label: "第 1 页 + 方向 + 回车", render: () => <TerminalKeyBar onKeys={noop} /> },
      {
        label: "第 2 页 + Ctrl 锁定",
        render: () => (
          <TerminalKeyBar
            initialPage={1}
            initialModifiers={{ ctrl: true, alt: false }}
            onKeys={noop}
          />
        ),
      },
      {
        label: "第 3 页 + Alt 锁定",
        render: () => (
          <TerminalKeyBar
            initialPage={2}
            initialModifiers={{ ctrl: false, alt: true }}
            onKeys={noop}
          />
        ),
      },
      { label: "disabled", render: () => <TerminalKeyBar disabled onKeys={noop} /> },
    ],
  },
];
