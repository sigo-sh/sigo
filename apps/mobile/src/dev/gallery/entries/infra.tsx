// Gallery：底座（原生 sheet、滚动容器、虚拟列表、横滑页、滑动动作、下拉刷新）。
// 容器类组件给固定高度，避免在 Gallery 的外层 ScrollView 里无限伸展。
import { useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import type PagerView from "react-native-pager-view";

import {
  Button,
  ContentScrollAnchor,
  DrawerEdgeHost,
  FlashList,
  FormScrollView,
  LineTabs,
  PullRefreshControl,
  Row,
  Screen,
  Sheet,
  SheetFlashList,
  SheetHeader,
  SheetScrollView,
  SwipeActions,
  SwipePager,
  useSheet,
  useSwipeTabsPager,
  type ScreenSurface,
} from "../../../ui/index.ts";
import { FILTER_OPTIONS, noop, SPACE, SPACE_NAMES, type FilterValue } from "../fixtures.ts";
import type { GalleryEntry } from "../gallery-types.ts";

const LIST_ITEMS = Array.from({ length: 30 }, (_, index) => `终端 ${index + 1}`);

function SheetDemo({ size }: { size: "content" | "large" }) {
  const sheet = useSheet();
  return (
    <>
      <Button variant="secondary" onPress={() => void sheet.present()}>
        {size === "large" ? "打开长列表 sheet" : "打开内容 sheet"}
      </Button>
      <Sheet controller={sheet} size={size} testID={`gallery-sheet-${size}`}>
        <SheetHeader title={size === "large" ? "全部终端" : "添加电脑"} close />
        {size === "large" ? (
          <SheetFlashList
            data={LIST_ITEMS}
            renderItem={({ item }) => <Row label={item} value="在线" divider inset />}
          />
        ) : (
          <SheetScrollView underHeader contentContainerClassName="gap-2 p-4">
            <Text className="text-body text-fg">在电脑上登录同一账号后，这里会出现它。</Text>
            <Button onPress={() => sheet.cancel()}>知道了</Button>
          </SheetScrollView>
        )}
      </Sheet>
    </>
  );
}

function SwipePagerDemo() {
  const [value, setValue] = useState<FilterValue>("all");
  const pagerRef = useRef<PagerView | null>(null);
  const values = FILTER_OPTIONS.map((option) => option.value);
  const binding = useSwipeTabsPager(values, value, setValue, pagerRef);
  return (
    <View className="h-[160px]">
      <LineTabs
        options={FILTER_OPTIONS}
        value={value}
        onChange={setValue}
        position={binding.position}
      />
      <SwipePager
        values={values}
        binding={binding}
        pagerRef={pagerRef}
        renderPage={(page) => (
          <View className="flex-1 items-center justify-center">
            <Text className="text-body text-fg-muted">{page}</Text>
          </View>
        )}
      />
    </View>
  );
}

function PullRefreshDemo() {
  const [refreshing, setRefreshing] = useState(false);
  return (
    <View className="h-[140px]">
      <ScrollView
        refreshControl={
          <PullRefreshControl refreshing={refreshing} onRefresh={() => setRefreshing(true)} />
        }
      >
        <Text className="p-4 text-body text-fg-muted">在这里下拉刷新。</Text>
        <Button size="small" variant="secondary" onPress={() => setRefreshing(false)}>
          结束刷新
        </Button>
      </ScrollView>
    </View>
  );
}

function ScreenDemo({ surface }: { surface: ScreenSurface }) {
  return (
    <View className="h-[80px] overflow-hidden rounded-card">
      <Screen surface={surface}>
        <Text className="p-4 text-body text-fg">{`surface=${surface}`}</Text>
      </Screen>
    </View>
  );
}

export const infraEntries: readonly GalleryEntry[] = [
  {
    component: "Sheet",
    states: [
      { label: "size=content", render: () => <SheetDemo size="content" /> },
      { label: "size=large", render: () => <SheetDemo size="large" /> },
    ],
  },
  {
    component: "SheetScrollView",
    states: [
      {
        label: "sheet 外即普通 ScrollView",
        render: () => (
          <SheetScrollView style={{ maxHeight: 80 }}>
            {SPACE_NAMES.map((name) => (
              <Row key={name} label={name} value="在线" />
            ))}
          </SheetScrollView>
        ),
      },
    ],
  },
  {
    component: "SheetFlashList",
    states: [
      {
        label: "sheet 外即普通 FlashList",
        render: () => (
          <View className="h-[120px]">
            <SheetFlashList
              data={LIST_ITEMS}
              renderItem={({ item }) => <Row label={item} value="在线" />}
            />
          </View>
        ),
      },
    ],
  },
  {
    component: "FlashList",
    states: [
      {
        label: "30 行虚拟列表",
        render: () => (
          <View className="h-[160px]">
            <FlashList
              data={LIST_ITEMS}
              renderItem={({ item }) => <Row label={item} value="空闲" divider />}
            />
          </View>
        ),
      },
    ],
  },
  {
    component: "FormScrollView",
    states: [
      {
        label: "表单滚动容器",
        render: () => (
          <View className="h-[100px]">
            <FormScrollView contentContainerClassName="gap-2 p-2">
              <Text className="text-body text-fg">键盘弹出时滚到聚焦的输入框。</Text>
              <Button variant="secondary" onPress={noop}>
                保存
              </Button>
            </FormScrollView>
          </View>
        ),
      },
    ],
  },
  {
    component: "ContentScrollAnchor",
    states: [
      {
        label: "直通子树",
        render: () => (
          <ContentScrollAnchor>
            <Text className="text-body text-fg-muted">主滚动容器锚（当前原样渲染）。</Text>
          </ContentScrollAnchor>
        ),
      },
    ],
  },
  {
    component: "DrawerEdgeHost",
    states: [
      {
        label: "直通子树",
        render: () => (
          <DrawerEdgeHost enabled onEdgePan={noop}>
            <Text className="text-body text-fg-muted">抽屉边缘手势门（当前原样渲染）。</Text>
          </DrawerEdgeHost>
        ),
      },
    ],
  },
  {
    component: "Screen",
    states: (["plain", "grouped", "chat"] as const).map((surface) => ({
      label: `surface=${surface}`,
      render: () => <ScreenDemo surface={surface} />,
    })),
  },
  {
    component: "SwipePager",
    states: [{ label: "和 LineTabs 联动", render: () => <SwipePagerDemo /> }],
  },
  {
    component: "SwipeActions",
    states: [
      {
        label: "侧栏底色与左右滑动作",
        render: () => (
          <SwipeActions
            testID="gallery-swipe"
            surface="sidebar"
            actions={[
              {
                key: "archive",
                label: "归档",
                icon: "folder-open-outline",
                tone: "neutral",
                onPress: noop,
              },
              {
                key: "delete",
                label: "删除",
                icon: "trash-outline",
                tone: "destructive",
                onPress: noop,
              },
            ]}
            leadingActions={[
              { key: "read", label: "已读", icon: "checkmark", tone: "accent", onPress: noop },
            ]}
          >
            <Row label={SPACE} value="左右滑动" />
          </SwipeActions>
        ),
      },
    ],
  },
  {
    component: "PullRefreshControl",
    states: [{ label: "受控刷新", render: () => <PullRefreshDemo /> }],
  },
];
