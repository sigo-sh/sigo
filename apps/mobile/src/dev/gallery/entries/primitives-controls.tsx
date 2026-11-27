// Gallery：交互原语（按钮、输入、开关、标签页、排序）。
import { useState } from "react";
import { View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import {
  Button,
  CardButton,
  Checkbox,
  Chip,
  DropButton,
  GlassIconButton,
  HeaderCapsuleButton,
  Icon,
  IconButton,
  Input,
  KeyCap,
  LineTabs,
  PillTabs,
  Segmented,
  SortControl,
  SortHeader,
  TimePicker,
  Toggle,
  type SortDirection,
} from "../../../ui/index.ts";
import { FILTER_OPTIONS, KEY_LABELS, noop, type FilterValue } from "../fixtures.ts";
import type { GalleryEntry } from "../gallery-types.ts";

const BUTTON_VARIANTS = [
  "accent",
  "primary",
  "secondary",
  "outline",
  "ghost",
  "link",
  "destructive",
] as const;

function ToggleDemo({ initial, disabled }: { initial: boolean; disabled?: boolean }) {
  const [on, setOn] = useState(initial);
  return (
    <Toggle
      on={on}
      onChange={setOn}
      accessibilityLabel="通知"
      {...(disabled === true && { disabled })}
    />
  );
}

function SegmentedDemo({ small }: { small: boolean }) {
  const [value, setValue] = useState<FilterValue>("all");
  return <Segmented options={FILTER_OPTIONS} value={value} onChange={setValue} small={small} />;
}

function LineTabsDemo({ size }: { size: "sm" | "md" | "lg" }) {
  const [value, setValue] = useState<FilterValue>("attention");
  return <LineTabs options={FILTER_OPTIONS} value={value} onChange={setValue} size={size} />;
}

function PillTabsDemo({ variant }: { variant: "fill" | "solid" }) {
  const [value, setValue] = useState<FilterValue>("active");
  return <PillTabs options={FILTER_OPTIONS} value={value} onChange={setValue} variant={variant} />;
}

function SortControlDemo() {
  const [direction, setDirection] = useState<SortDirection>("desc");
  return (
    <SortControl
      label="最近活动"
      direction={direction}
      onPressLabel={noop}
      onToggleDirection={() => setDirection((current) => (current === "asc" ? "desc" : "asc"))}
      testID="gallery-sort-control"
    />
  );
}

function TimePickerDemo() {
  const [value, setValue] = useState(() => new Date(2026, 10, 27, 22, 30));
  return (
    <TimePicker
      value={value}
      onChange={setValue}
      accessibilityLabel="提醒时间"
      minuteInterval={5}
    />
  );
}

function InputDemo({ initial, editable }: { initial: string; editable: boolean }) {
  const [value, setValue] = useState(initial);
  return (
    <Input
      accessibilityLabel="电脑名称"
      placeholder="给这台电脑起个名字"
      value={value}
      onChangeText={setValue}
      editable={editable}
    />
  );
}

function IconDemo() {
  const colors = useThemeColors();
  return (
    <View className="flex-row gap-3">
      <Icon name="terminal-outline" size={22} color={colors.fg} />
      <Icon name="checkmark-circle" size={22} color={colors.statusDone} />
      <Icon name="alert-circle" size={22} color={colors.statusAttention} />
      <Icon name="close-circle-outline" size={22} color={colors.danger} />
    </View>
  );
}

export const primitiveControlEntries: readonly GalleryEntry[] = [
  {
    component: "Button",
    states: [
      ...BUTTON_VARIANTS.map((variant) => ({
        label: `variant=${variant}`,
        render: () => (
          <Button variant={variant} onPress={noop}>
            继续
          </Button>
        ),
      })),
      {
        label: "size=small / regular / large",
        render: () => (
          <View className="gap-2">
            <Button size="small" variant="secondary" onPress={noop}>
              小号
            </Button>
            <Button size="regular" variant="secondary" onPress={noop}>
              常规
            </Button>
            <Button size="large" variant="secondary" onPress={noop}>
              大号
            </Button>
          </View>
        ),
      },
      {
        label: "图标 + 副标题",
        render: () => (
          <Button leftIcon="add" rightIcon="chevron-forward" sub="需要电脑在线" onPress={noop}>
            新建终端
          </Button>
        ),
      },
      {
        label: "disabled / loading",
        render: () => (
          <View className="gap-2">
            <Button disabled onPress={noop}>
              不可用
            </Button>
            <Button loading onPress={noop}>
              提交中
            </Button>
          </View>
        ),
      },
    ],
  },
  {
    component: "CardButton",
    states: [
      { label: "size=md", render: () => <CardButton label="添加电脑" icon="add" onPress={noop} /> },
      {
        label: "size=sm",
        render: () => <CardButton label="复制链接" icon="copy-outline" size="sm" onPress={noop} />,
      },
      {
        label: "tone=destructive",
        render: () => (
          <CardButton label="删除设备" icon="trash-outline" tone="destructive" onPress={noop} />
        ),
      },
      {
        label: "disabled / loading",
        render: () => (
          <View className="gap-2">
            <CardButton label="不可用" onPress={noop} disabled />
            <CardButton label="处理中" onPress={noop} loading />
          </View>
        ),
      },
    ],
  },
  {
    component: "Checkbox",
    states: [
      {
        label: "checked × size",
        render: () => (
          <View className="flex-row gap-4">
            <Checkbox checked={false} />
            <Checkbox checked />
            <Checkbox checked={false} size="sm" />
            <Checkbox checked size="sm" />
          </View>
        ),
      },
    ],
  },
  {
    component: "Chip",
    states: [
      {
        label: "variant=filter，on / off",
        render: () => (
          <View className="flex-row flex-wrap gap-2">
            <Chip on onPress={noop}>
              等你处理
            </Chip>
            <Chip on={false} onPress={noop}>
              已完成
            </Chip>
          </View>
        ),
      },
      {
        label: "variant=suggestion + 图标",
        render: () => (
          <View className="flex-row flex-wrap gap-2">
            <Chip variant="suggestion" leftIcon="flash-outline" onPress={noop}>
              批准
            </Chip>
            <Chip variant="suggestion" rightIcon="chevron-down" onPress={noop}>
              更多
            </Chip>
          </View>
        ),
      },
      {
        label: "disabled",
        render: () => (
          <Chip disabled onPress={noop}>
            不可用
          </Chip>
        ),
      },
    ],
  },
  {
    component: "DropButton",
    states: [
      {
        label: "默认 / grow 截断",
        render: () => (
          <View className="flex-row gap-2">
            <DropButton
              label="全部"
              onPress={noop}
              testID="gallery-drop"
              accessibilityLabel="筛选"
            />
            <DropButton
              label="一个很长很长很长很长的筛选条件"
              grow
              onPress={noop}
              testID="gallery-drop-grow"
              accessibilityLabel="筛选"
            />
          </View>
        ),
      },
    ],
  },
  {
    component: "GlassIconButton",
    states: [
      {
        label: "variant=glass / prominent / disabled",
        render: () => (
          <View className="flex-row gap-3">
            <GlassIconButton name="close" accessibilityLabel="关闭" onPress={noop} />
            <GlassIconButton
              name="arrow-up"
              variant="prominent"
              accessibilityLabel="发送"
              onPress={noop}
            />
            <GlassIconButton name="add" accessibilityLabel="新建" onPress={noop} disabled />
          </View>
        ),
      },
    ],
  },
  {
    component: "HeaderCapsuleButton",
    states: [
      {
        label: "默认",
        render: () => (
          <HeaderCapsuleButton accessibilityLabel="选择电脑" onPress={noop}>
            <Button variant="link" size="small" onPress={noop}>
              MacBook Pro
            </Button>
          </HeaderCapsuleButton>
        ),
      },
    ],
  },
  {
    component: "IconButton",
    states: [
      {
        label: "tone × active × badge × disabled",
        render: () => (
          <View className="flex-row gap-3">
            <IconButton name="search" accessibilityLabel="搜索" onPress={noop} />
            <IconButton
              name="options-outline"
              tone="strong"
              accessibilityLabel="筛选"
              onPress={noop}
            />
            <IconButton name="notifications-outline" active badge accessibilityLabel="通知" />
            <IconButton name="trash-outline" disabled accessibilityLabel="删除" onPress={noop} />
          </View>
        ),
      },
    ],
  },
  { component: "Icon", states: [{ label: "字形 × 语义色", render: () => <IconDemo /> }] },
  {
    component: "Input",
    states: [
      { label: "空（占位）", render: () => <InputDemo initial="" editable /> },
      { label: "已填", render: () => <InputDemo initial="MacBook Pro" editable /> },
      { label: "不可编辑", render: () => <InputDemo initial="MacBook Pro" editable={false} /> },
    ],
  },
  {
    component: "KeyCap",
    states: [
      {
        label: "默认 / active / disabled",
        render: () => (
          <View className="flex-row gap-2">
            <KeyCap label={KEY_LABELS[0]} onPress={noop} />
            <KeyCap label={KEY_LABELS[1]} active onPress={noop} />
            <KeyCap label={KEY_LABELS[2]} disabled onPress={noop} />
          </View>
        ),
      },
    ],
  },
  {
    component: "LineTabs",
    states: [
      { label: "size=sm", render: () => <LineTabsDemo size="sm" /> },
      { label: "size=md", render: () => <LineTabsDemo size="md" /> },
      { label: "size=lg", render: () => <LineTabsDemo size="lg" /> },
    ],
  },
  {
    component: "PillTabs",
    states: [
      { label: "variant=fill", render: () => <PillTabsDemo variant="fill" /> },
      { label: "variant=solid", render: () => <PillTabsDemo variant="solid" /> },
    ],
  },
  {
    component: "Segmented",
    states: [
      { label: "常规", render: () => <SegmentedDemo small={false} /> },
      { label: "small", render: () => <SegmentedDemo small /> },
    ],
  },
  { component: "SortControl", states: [{ label: "可切方向", render: () => <SortControlDemo /> }] },
  {
    component: "SortHeader",
    states: [
      {
        label: "asc / desc / 未排序",
        render: () => (
          <View className="flex-row justify-between">
            <SortHeader label="名称" direction="asc" onPress={noop} testID="gallery-sort-asc" />
            <SortHeader label="时间" direction="desc" onPress={noop} testID="gallery-sort-desc" />
            <SortHeader
              label="状态"
              direction={null}
              size="xs"
              align="end"
              onPress={noop}
              testID="gallery-sort-none"
            />
          </View>
        ),
      },
    ],
  },
  {
    component: "TimePicker",
    states: [{ label: "22:30，5 分钟档", render: () => <TimePickerDemo /> }],
  },
  {
    component: "Toggle",
    states: [
      { label: "off", render: () => <ToggleDemo initial={false} /> },
      { label: "on", render: () => <ToggleDemo initial /> },
      { label: "disabled", render: () => <ToggleDemo initial disabled /> },
    ],
  },
];
