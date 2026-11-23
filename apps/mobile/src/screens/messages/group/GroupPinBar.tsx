// 置顶条 + 置顶列表 sheet（SIGLA-2331 照 `mobile-group` 置顶条 / `mobile-group-sheet-pins` 稿）：条上是最新一条置顶的
// 快照，点正文跳原消息；右侧列表钮开 sheet（新 → 旧，每频道 ≤ 50 条）。已归档标 Archived（服务端下发），原消息已删显示
// Message deleted，纯图片显示 Photo 占位（预览三态在内核）。sheet 归置顶条自持（ADR-0233）。
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { GroupPinView } from "@sigla/social";
import { groupPinPreviewOf } from "@sigla/social/shell";

import { useDmPeer } from "../../../platform/social/useDmPeer";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Icon,
  IconButton,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  Tag,
  useSheet,
} from "../../../ui";

export function GroupPinBar({
  pins,
  onJump,
}: {
  /** 新 → 旧。 */
  readonly pins: readonly GroupPinView[];
  readonly onJump: (seq: number) => void;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const colors = useThemeColors();
  const sheet = useSheet<number>();
  const latest = pins[0];
  if (latest === undefined) return null;
  const openList = () => {
    // 选中一行 = 以它的序号确认；原生关闭完成后再跳（不在 sheet 收起途中滚动列表）。
    void sheet.present().then((result) => {
      if (result.status === "confirmed") onJump(result.value);
    });
  };
  return (
    <View
      testID="group-pins"
      className="mx-gutter mb-2 flex-row items-center gap-2.5 rounded-card bg-fill-2 py-1.5 pl-3 pr-1"
    >
      <Icon name="pin" size={15} color={colors.primary} />
      <Pressable
        testID={`group-pin-${latest.seq}`}
        accessibilityRole="button"
        accessibilityLabel={t`Jump to pinned message`}
        className="min-w-0 flex-1 gap-px"
        onPress={() => onJump(latest.seq)}
      >
        <Text className="text-caption font-semibold text-primary">{t`Pinned message`}</Text>
        <Text numberOfLines={1} className="text-label text-foreground">
          <GroupPinPreviewText pin={latest} />
        </Text>
      </Pressable>
      <IconButton
        testID="group-pins-all"
        name="reader-outline"
        size={36}
        accessibilityLabel={i18n._(msg({ message: `All pins · ${ph({ count: pins.length })}` }))}
        onPress={openList}
      />
      <Sheet controller={sheet} testID="group-pins-sheet">
        <SheetHeader
          title={i18n._(msg({ message: `Pinned messages · ${ph({ count: pins.length })}` }))}
        />
        <SheetScrollView style={{ maxHeight: sheetBodyListMaxHeight(height) }}>
          <View className="mx-gutter mb-6 mt-1 overflow-hidden rounded-card bg-card">
            {pins.map((pin) => (
              <GroupPinRow key={pin.seq} pin={pin} onPress={() => sheet.confirm(pin.seq)} />
            ))}
          </View>
        </SheetScrollView>
      </Sheet>
    </View>
  );
}

function GroupPinRow({
  pin,
  onPress,
}: {
  readonly pin: GroupPinView;
  readonly onPress: () => void;
}) {
  const { t, i18n } = useLingui();
  const sender = useDmPeer(pin.senderId);
  const who = sender.user?.username ? `@${sender.user.username}` : sender.name;
  const time = i18n.date(new Date(pin.messageCreatedAt), {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <Pressable
      testID={`group-pins-row-${pin.seq}`}
      accessibilityRole="button"
      accessibilityLabel={i18n._(msg({ message: `Jump to message from ${ph({ who })}` }))}
      onPress={onPress}
      className="border-hair gap-1 border-b px-4 py-3"
    >
      <View className="flex-row items-center gap-1.5">
        <Text className="text-label font-bold text-foreground">{who}</Text>
        <Text className="flex-1 text-caption text-text-3">{time}</Text>
        {pin.archived === true && <Tag>{t`Archived`}</Tag>}
      </View>
      <Text numberOfLines={3} className="text-body text-foreground">
        <GroupPinPreviewText pin={pin} />
      </Text>
    </Pressable>
  );
}

/** 预览三态：已删（斜体灰）· 纯图片（Photo）· 正文快照。 */
function GroupPinPreviewText({ pin }: { readonly pin: GroupPinView }) {
  const { t, i18n } = useLingui();
  const preview = groupPinPreviewOf(pin);
  if (preview.kind === "deleted")
    return <Text className="italic text-text-3">{t`Message deleted`}</Text>;
  if (preview.kind === "photo")
    return (
      <Text testID="group-pin-photo" className="text-muted-foreground">
        {preview.count > 1
          ? i18n._(msg({ message: `${ph({ count: preview.count })} photos` }))
          : t`Photo`}
      </Text>
    );
  return <>{preview.text}</>;
}
