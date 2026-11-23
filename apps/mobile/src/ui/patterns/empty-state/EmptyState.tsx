// 组合件 · 列表空态（对照 screen-positions.jsx `Empty`）—— 头图 `IconHero`（neutral · md）+ 上下 64 留白。
// 用于内容区够高的列表空态（如 Account · Perps 的持仓 / 挂单）；交易页面板高度受限，仍用一行灰字。
// 图标块 / 字号 / 底色全归 IconHero（SIGLA-1604），本件只管空态的留白。
// 可选 title / action（SIGLA-1678，稿 `MobileEmptyState`）= iOS ContentUnavailableView 形态：图标 + 标题 + 一句话 + 一个 pill 按钮。
// 稿里标题是 title-lg、标题与正文间距同图标块间距（12.25），与 IconHero md 的标题档不同，故有标题时本件只借 IconHero 画图标块。
// iOS 17+ 走 `@expo/ui` 的 SwiftUI `ContentUnavailableView`（SIGLA-1689 / ADR-0203 决策 2）：图标 / 标题 / 说明归系统排版，
// 操作按钮系统视图没有槽位，仍用 RN `Button` 接在下方。iOS < 17（最低支持 16.4）与 Android 走 JS 件。
// SF Symbol 取图标总映射表（`foundation/iconName`，SIGLA-1692）：`icon` 只收表内的键，每个空态图标在 iOS 上都有对照，
// 不存在「没有对照就回落 JS 件」这条路。
import { Platform, Text, View } from "react-native";
import { ContentUnavailableView } from "@expo/ui/swift-ui";

import { ICON_SF_SYMBOLS, type IconName } from "../../foundation/iconName";
import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";
import { Button } from "../../primitives/button/Button";
import { IconHero } from "../../primitives/icon-hero/IconHero";

export interface EmptyStateAction {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string;
}

// ContentUnavailableView 是 iOS 17 起的系统视图
function supportsContentUnavailableView(): boolean {
  return Platform.OS === "ios" && Number.parseInt(String(Platform.Version), 10) >= 17;
}

interface EmptyStateProps {
  icon: IconName;
  title?: string;
  text: string;
  action?: EmptyStateAction;
  testID?: string;
}

export function EmptyState(props: EmptyStateProps) {
  return supportsContentUnavailableView() ? (
    <IosEmptyState {...props} />
  ) : (
    <JsEmptyState {...props} />
  );
}

function IosEmptyState({ icon, title, text, action, testID }: EmptyStateProps) {
  return (
    <View testID={testID} className="px-5 py-8">
      <SwiftUIHost matchContents={{ vertical: true }}>
        <ContentUnavailableView
          title={title}
          systemImage={ICON_SF_SYMBOLS[icon]}
          description={text}
        />
      </SwiftUIHost>
      {action !== undefined && <EmptyStateButton action={action} />}
    </View>
  );
}

function EmptyStateButton({ action }: { readonly action: EmptyStateAction }) {
  return (
    <View className="mt-[16px] items-center">
      <Button variant="primary" size="regular" testID={action.testID} onPress={action.onPress}>
        {action.label}
      </Button>
    </View>
  );
}

function JsEmptyState({ icon, title, text, action, testID }: EmptyStateProps) {
  return (
    <View testID={testID} className="px-5 py-16">
      {title === undefined ? (
        <IconHero icon={icon} tone="neutral">
          {text}
        </IconHero>
      ) : (
        <>
          <IconHero icon={icon} tone="neutral" />
          <Text
            accessibilityRole="header"
            className="text-center text-title-lg font-bold text-foreground"
          >
            {title}
          </Text>
          <Text className="mt-3.5 text-center text-body leading-5 text-muted-foreground">
            {text}
          </Text>
        </>
      )}
      {action !== undefined && <EmptyStateButton action={action} />}
    </View>
  );
}
