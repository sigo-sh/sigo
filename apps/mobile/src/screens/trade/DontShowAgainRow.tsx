// 确认页的「不再提示」行 + 下单确认那一份的读写 hook（SIGLA-500；SIGLA-527 起市价平仓 review 也用这一行）。
//
// 落点在 trade 区块根而不是任一面内：被 order-form / spot / positions 三个面消费，
// 放进任一面会被 `no-sibling-face-import` 当场拦下（最近共同祖先就是这里）。
//
// 行本体是纯呈现的，绑哪个偏好由父决定：下单确认走下面的 `useDontShowOrderConfirmAgain`（值本身是
// 反向的 `confirmBeforeOrder`，故要取反），市价平仓 review 直接绑正向的 `skipMarketCloseConfirm`。
//
// 语义故意是**正向的「不再提示」**（勾上＝以后不弹），与共享 store 里 `confirmBeforeOrder`
// （开＝弹）互为取反。取反只做一次，就在下面这个 hook 里——两个确认页都从它拿值，
// 谁都不再各自写一遍 `!confirmBeforeOrder`。
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { setConfirmBeforeOrder, useConfirmBeforeOrder } from "@sigla/trade-settings";

import { Checkbox, Toggle } from "../../ui";

/**
 * 确认页的「不再提示」读写口：反应式读共享设置并翻成正向语义。
 * 勾上即刻写 store（下一笔起生效）；当前这笔仍走完既定确认——`run()` 已经捕获了本次判据。
 */
export function useDontShowOrderConfirmAgain(): {
  readonly isDontShowAgain: boolean;
  readonly setDontShowAgain: (next: boolean) => void;
} {
  const confirmBeforeOrder = useConfirmBeforeOrder();
  return {
    isDontShowAgain: !confirmBeforeOrder,
    setDontShowAgain: (next: boolean) => {
      setConfirmBeforeOrder(!next);
    },
  };
}

/**
 * 下单确认页那一档的呈现（稿 `screen-trade.jsx` L2615-2646）：**左勾选框 + 单行文案**；
 * 稿尾巴那句「去设置里改」已按大佬 10-05 裁决删掉。与下面 `DontShowAgainRow` 的开关式是**两种宿主的两种呈现**，
 * 不是分叉——稿里设置面用开关、确认弹窗用勾选框，值仍是同一个共享设置（同走上面那个 hook）。
 *
 * 可点与 a11y 归本行（`Checkbox` 原语刻意纯视觉）。
 */
export function OrderConfirmDontShowAgainRow({
  isChecked,
  onChange,
  testID = "dont-show-again-checkbox",
}: {
  readonly isChecked: boolean;
  readonly onChange: (next: boolean) => void;
  readonly testID?: string;
}) {
  const { t } = useLingui();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: isChecked }}
      accessibilityLabel={t`Don't show this again`}
      onPress={() => {
        onChange(!isChecked);
      }}
      className="flex-row items-center gap-[9px] py-0.5"
    >
      <Checkbox checked={isChecked} />
      {/* 稿 L2643-2645：SANS 13 / `T.text2`。 */}
      <Text className="font-normal text-body text-muted-foreground">
        <Trans>Don&apos;t show this again</Trans>
      </Text>
    </Pressable>
  );
}

/**
 * presentational：当前值与写入由父注入（下单确认页的父从 `useDontShowOrderConfirmAgain` 取）。
 *
 * `testID` 可覆盖：同一行服务多个确认面，UI flow 要能分辨自己点的是哪一个开关
 * （Toggle 的滑块 testID 带 `-on`/`-off` 后缀，是纯图形控件唯一可断言的当前值）。
 * 缺省保持下单确认页原值，既有 flow 的锚点不动。
 */
export function DontShowAgainRow({
  isChecked,
  onChange,
  testID = "dont-show-again-toggle",
}: {
  readonly isChecked: boolean;
  readonly onChange: (next: boolean) => void;
  readonly testID?: string;
}) {
  const { t } = useLingui();
  return (
    <View className="mt-3.5 flex-row items-center justify-between">
      <Text className="font-normal text-body text-muted-foreground">
        <Trans>Don&apos;t show this again</Trans>
      </Text>
      <Toggle
        on={isChecked}
        onChange={onChange}
        testID={testID}
        accessibilityLabel={t`Don't show this again`}
      />
    </View>
  );
}
