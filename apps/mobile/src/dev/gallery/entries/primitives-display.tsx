// Gallery：展示原语（卡片、行、状态、骨架、二维码）。
import { useState } from "react";
import { Text, View } from "react-native";

import {
  Button,
  Card,
  Divider,
  FieldError,
  GlassBackdrop,
  GridCell,
  IconHero,
  Inset,
  KeyedFadeIn,
  ListEmpty,
  QrCard,
  Row,
  SectionTitle,
  Skeleton,
  SkeletonBlocks,
  SpaceTile,
  Spinner,
  StatusDot,
  StatusLabel,
  Tag,
  UnreadTitle,
  type Status,
} from "../../../ui/index.ts";
import { noop, QR_VALUE, SPACE_NAMES } from "../fixtures.ts";
import type { GalleryEntry } from "../gallery-types.ts";

const STATUSES: readonly Status[] = ["attention", "active", "done", "idle"];
const TAG_TONES = ["neutral", "accent", "success", "warning", "destructive"] as const;
const HERO_TONES = ["success", "destructive", "accent", "warning", "neutral"] as const;

function KeyedFadeInDemo() {
  const [index, setIndex] = useState(0);
  const name = SPACE_NAMES[index % SPACE_NAMES.length] ?? "";
  return (
    <View className="gap-2">
      <KeyedFadeIn contentKey={name}>
        <Text className="text-title text-fg">{name}</Text>
      </KeyedFadeIn>
      <Button size="small" variant="secondary" onPress={() => setIndex((value) => value + 1)}>
        换一个
      </Button>
    </View>
  );
}

function CardBody({ title }: { title: string }) {
  return <Text className="text-body text-fg">{title}</Text>;
}

export const primitiveDisplayEntries: readonly GalleryEntry[] = [
  {
    component: "Card",
    states: [
      {
        label: "默认",
        render: () => (
          <Card>
            <CardBody title="herdbeat · 3 个终端" />
          </Card>
        ),
      },
      {
        label: "selected",
        render: () => (
          <Card selected onPress={noop}>
            <CardBody title="选中的卡片" />
          </Card>
        ),
      },
      {
        label: "pad=sm, radius=grouped",
        render: () => (
          <Card pad="sm" radius="grouped">
            <CardBody title="分组卡片" />
          </Card>
        ),
      },
      {
        label: "disabled / loading",
        render: () => (
          <View className="gap-2">
            <Card disabled onPress={noop}>
              <CardBody title="不可点" />
            </Card>
            <Card loading onPress={noop}>
              <CardBody title="加载中" />
            </Card>
          </View>
        ),
      },
    ],
  },
  {
    component: "Divider",
    states: [
      {
        label: "horizontal / vertical",
        render: () => (
          <View className="gap-3">
            <Divider />
            <View className="h-6 flex-row items-center gap-3">
              <Text className="text-body text-fg">左</Text>
              <Divider orientation="vertical" />
              <Text className="text-body text-fg">右</Text>
            </View>
          </View>
        ),
      },
    ],
  },
  {
    component: "FieldError",
    states: [
      { label: "size=sm", render: () => <FieldError size="sm">名称不能为空。</FieldError> },
      { label: "size=md", render: () => <FieldError>这个地址连不上。</FieldError> },
      {
        label: "size=lg, centered",
        render: () => (
          <FieldError size="lg" centered>
            链接已过期，请重新扫码。
          </FieldError>
        ),
      },
    ],
  },
  {
    component: "GlassBackdrop",
    states: (["capsule", "circle"] as const).map((shape) => ({
      label: `shape=${shape}`,
      render: () => (
        <View className={shape === "circle" ? "h-12 w-12" : "h-12 w-40"}>
          <GlassBackdrop shape={shape} />
        </View>
      ),
    })),
  },
  {
    component: "GridCell",
    states: [
      {
        label: "tone × align",
        render: () => (
          <View className="flex-row gap-4">
            <GridCell label="终端" value="3" />
            <GridCell label="等你处理" value="1" tone="warning" />
            <GridCell label="已完成" value="12" tone="success" align="right" />
          </View>
        ),
      },
    ],
  },
  {
    component: "IconHero",
    states: HERO_TONES.map((tone) => ({
      label: `tone=${tone}`,
      render: () => (
        <IconHero
          icon="checkmark-circle"
          tone={tone}
          size={tone === "neutral" ? "sm" : "md"}
          title="已连接到电脑"
          meta={<Tag tone="success">在线</Tag>}
        >
          MacBook Pro · 刚刚
        </IconHero>
      ),
    })),
  },
  {
    component: "Inset",
    states: [
      {
        label: "默认",
        render: () => (
          <Inset>
            <Text className="text-body text-fg">内容按页面边距缩进。</Text>
          </Inset>
        ),
      },
    ],
  },
  {
    component: "KeyedFadeIn",
    states: [{ label: "换 key 淡入", render: () => <KeyedFadeInDemo /> }],
  },
  {
    component: "ListEmpty",
    states: [{ label: "默认", render: () => <ListEmpty text="还没有终端。" /> }],
  },
  {
    component: "QrCard",
    states: [
      { label: "size=md", render: () => <QrCard value={QR_VALUE} /> },
      { label: "size=lg", render: () => <QrCard value={QR_VALUE} size="lg" /> },
    ],
  },
  {
    component: "Row",
    states: [
      {
        label: "size × tone",
        render: () => (
          <View>
            <Row label="电脑" value="MacBook Pro" size="lg" divider />
            <Row label="状态" value="在线" tone="success" divider />
            <Row label="延迟" value="42 ms" size="sm" tone="warning" divider />
            <Row label="错误" value="连不上" size="xs" tone="destructive" />
          </View>
        ),
      },
      {
        label: "sub / chevron / infoHint",
        render: () => (
          <Row
            label="中继"
            value="relay.example.com"
            sub="端到端加密"
            chevron
            infoHint="中继只转发密文。"
            onPress={noop}
          />
        ),
      },
    ],
  },
  {
    component: "SectionTitle",
    states: [{ label: "默认", render: () => <SectionTitle>我的电脑</SectionTitle> }],
  },
  {
    component: "Skeleton",
    states: [
      {
        label: "animated / 静态",
        render: () => (
          <View className="gap-2">
            <Skeleton className="h-4 w-40 rounded-md" />
            <Skeleton className="h-4 w-24 rounded-md" animated={false} />
          </View>
        ),
      },
    ],
  },
  {
    component: "SkeletonBlocks",
    states: [
      {
        label: "成组",
        render: () => (
          <SkeletonBlocks className="gap-2">
            <Skeleton className="h-[58px] w-full rounded-card" />
            <Skeleton className="h-[58px] w-full rounded-card" />
          </SkeletonBlocks>
        ),
      },
    ],
  },
  {
    component: "SpaceTile",
    states: [
      {
        label: "tone=1..4",
        render: () => (
          <View className="flex-row gap-3">
            <SpaceTile letter="H" tone={1} />
            <SpaceTile letter="S" tone={2} />
            <SpaceTile letter="R" tone={3} />
            <SpaceTile letter="N" tone={4} />
          </View>
        ),
      },
    ],
  },
  {
    component: "Spinner",
    states: [
      {
        label: "tone=accent / neutral",
        render: () => (
          <View className="flex-row gap-4">
            <Spinner accessibilityLabel="加载中" />
            <Spinner tone="neutral" accessibilityLabel="加载中" />
          </View>
        ),
      },
    ],
  },
  {
    component: "StatusDot",
    states: [
      {
        label: "四种状态 × size",
        render: () => (
          <View className="flex-row items-center gap-3">
            {STATUSES.map((status) => (
              <StatusDot key={status} status={status} />
            ))}
            {STATUSES.map((status) => (
              <StatusDot key={`sm-${status}`} status={status} size="sm" />
            ))}
          </View>
        ),
      },
    ],
  },
  {
    component: "StatusLabel",
    states: [
      {
        label: "四种状态",
        render: () => (
          <View className="gap-1">
            {STATUSES.map((status) => (
              <StatusLabel key={status} status={status} />
            ))}
          </View>
        ),
      },
    ],
  },
  {
    component: "Tag",
    states: [
      {
        label: "五种 tone",
        render: () => (
          <View className="flex-row flex-wrap gap-2">
            {TAG_TONES.map((tone) => (
              <Tag key={tone} tone={tone}>
                {tone}
              </Tag>
            ))}
          </View>
        ),
      },
    ],
  },
  {
    component: "UnreadTitle",
    states: [
      {
        label: "未读 / 已读",
        render: () => (
          <View className="gap-1">
            <UnreadTitle unread className="text-body">
              herdbeat 需要你批准
            </UnreadTitle>
            <UnreadTitle unread={false} className="text-body">
              sigo-web 已完成
            </UnreadTitle>
          </View>
        ),
      },
    ],
  },
];
