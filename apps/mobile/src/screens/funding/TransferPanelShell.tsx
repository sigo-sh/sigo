// 资金面（Deposit / Withdraw）的共用版式：可滚表单身 + 吸底 CTA（设计稿 screen-transfer.jsx）。
//
// CTA 吸底而不是排在滚动流末尾：键盘升起、内容滚到中段时按钮恒在手边。代价是「聚焦框不能被
// footer 挡住」——keyboard-controller 的 `bottomOffset` 默认只留 16 的呼吸位，footer 有多高它
// 并不知道，故这里量出 footer 实高再喂回去（漏了这一步，键盘升起时金额框会正好躲在 CTA 后面）。
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { BottomActionBar, FormScrollView, KEYBOARD_BOTTOM_OFFSET } from "../../ui";

interface Props {
  readonly children: ReactNode;
  /** 吸底 CTA：单颗按钮，或并列两颗时传带 key 的数组（栏内等分，见 `BottomActionBar` split）。 */
  readonly footer: ReactNode;
}

export function TransferPanelShell({ children, footer }: Props) {
  const [footerHeight, setFooterHeight] = useState(0);

  return (
    <View className="flex-1">
      <FormScrollView
        className="flex-1"
        contentContainerClassName="gap-3 p-gutter"
        bottomOffset={footerHeight + KEYBOARD_BOTTOM_OFFSET}
      >
        {children}
      </FormScrollView>
      <BottomActionBar onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}>
        {footer}
      </BottomActionBar>
    </View>
  );
}
