// 动作型 pull-down 菜单（Android / 非 iOS 退化）：点触发件开动作列表 ChoiceSheet，
// 无选中值、不画图标；onAction 在原生关闭完成后才落。
import type { ReactElement } from "react";
import { Pressable } from "react-native";

import { Sheet } from "../../infra/sheet/Sheet.tsx";
import { useSheet } from "../../infra/sheet/useSheet.ts";
import { ChoiceSheet } from "../choice-sheet/ChoiceSheet.tsx";

export interface ActionMenuAction<K extends string> {
  readonly key: K;
  readonly label: string;
  /** iOS 行首 SF Symbol（Android sheet 不画图标）；Herdbeat 公开 API 用字符串名。 */
  readonly systemImage?: string;
  /** `destructive` = 破坏性动作。 */
  readonly tone?: "destructive";
}

export interface ActionMenuProps<K extends string> {
  readonly title: string;
  readonly actions: ReadonlyArray<ActionMenuAction<K>>;
  readonly onAction: (key: K) => void;
  readonly testID: string;
  readonly accessibilityLabel?: string;
  readonly children: ReactElement;
}

export function ActionMenu<K extends string>({
  title,
  actions,
  onAction,
  testID,
  accessibilityLabel,
  children,
}: ActionMenuProps<K>) {
  const sheet = useSheet<K>();
  const open = async () => {
    const outcome = await sheet.present();
    if (outcome.status === "confirmed") onAction(outcome.value);
  };
  return (
    <>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={() => void open()}
      >
        {children}
      </Pressable>
      <Sheet controller={sheet} testID={`${testID}-native-sheet`}>
        <ChoiceSheet
          title={title}
          options={actions.map((action) => ({
            value: action.key,
            label: action.label,
            ...(action.tone === undefined ? {} : { tone: action.tone }),
          }))}
          testID={testID}
          onSelect={sheet.confirm}
        />
      </Sheet>
    </>
  );
}
