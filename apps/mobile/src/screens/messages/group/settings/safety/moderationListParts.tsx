// 白名单 / 屏蔽词两页共用的列表件（SIGLA-2334，稿 `mobile-group-settings-links` / `-words`）：
// 顶部「输入 + Add」一行（错误态描红框）、条目行（可删的带红色 ⊖）、超出时的「and N more」。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { iosMetrics } from "../../../../../platform/theme/shape.generated";
import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, Card, Icon, Input } from "../../../../../ui";

/** 描红框贴卡片圆角（iOS inset grouped 圆角）。 */
const GROUPED_RADIUS = iosMetrics["grouped-radius"];

export function AddEntryRow({
  testID,
  value,
  placeholder,
  invalid,
  disabled,
  addDisabled,
  onChangeText,
  onAdd,
}: {
  readonly testID: string;
  readonly value: string;
  readonly placeholder: string;
  readonly invalid: boolean;
  readonly disabled: boolean;
  readonly addDisabled: boolean;
  readonly onChangeText: (text: string) => void;
  readonly onAdd: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <Card pad="none" radius="grouped" className="overflow-hidden">
      <View
        className="min-h-[52px] flex-row items-center gap-2 py-1.5 pl-gutter pr-2"
        style={
          invalid
            ? { borderWidth: 1, borderColor: colors.short, borderRadius: GROUPED_RADIUS }
            : undefined
        }
      >
        <Input
          testID={testID}
          value={value}
          placeholder={placeholder}
          accessibilityLabel={placeholder}
          editable={!disabled}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onChangeText={onChangeText}
          onSubmitEditing={onAdd}
          className="min-w-0 flex-1 p-0 text-title text-foreground"
        />
        <Button
          testID={`${testID}-add`}
          variant="primary"
          size="small"
          disabled={addDisabled}
          onPress={onAdd}
        >
          {t`Add`}
        </Button>
      </View>
    </Card>
  );
}

export function EntryRows({
  testID,
  entries,
  mono = false,
  onRemove,
}: {
  readonly testID: string;
  readonly entries: readonly string[];
  readonly mono?: boolean;
  /** null = 只读（平台项 / 无权限）。 */
  readonly onRemove: ((entry: string) => void) | null;
}) {
  const { i18n } = useLingui();
  const colors = useThemeColors();
  if (entries.length === 0) return null;
  return (
    <Card pad="none" radius="grouped" className="overflow-hidden">
      {entries.map((entry, index) => (
        <View key={entry} className="pl-gutter" testID={`${testID}-${entry}`}>
          <View
            className={`min-h-[44px] flex-row items-center gap-2 pr-1 ${
              index === entries.length - 1 ? "" : "border-b border-hair"
            }`}
          >
            <Text
              className={`min-w-0 flex-1 text-title text-foreground ${mono ? "font-mono" : ""}`}
              numberOfLines={1}
            >
              {entry}
            </Text>
            {onRemove !== null && (
              <Pressable
                testID={`${testID}-remove-${entry}`}
                accessibilityRole="button"
                accessibilityLabel={i18n._(msg({ message: `Remove ${ph({ entry })}` }))}
                onPress={() => onRemove(entry)}
                className="size-11 items-center justify-center"
              >
                <Icon name="remove-circle-outline" size={22} color={colors.short} />
              </Pressable>
            )}
          </View>
        </View>
      ))}
    </Card>
  );
}

/** 分组页眉（稿：12/16 600 大写 text-3，左右 16）。 */
export function ListCaption({ children }: { readonly children: string }) {
  return (
    <Text className="px-gutter text-label font-semibold uppercase tracking-wide text-text-3">
      {children}
    </Text>
  );
}
