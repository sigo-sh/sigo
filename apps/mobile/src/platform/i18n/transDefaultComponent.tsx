import type { JSX } from "react";
import { Text } from "react-native";
import type { TransRenderProps } from "@lingui/react";

/**
 * Lingui `I18nProvider` 的 `defaultComponent`（ADR-0012）——`<Trans>` 在 RN 下渲染的**元素**外壳。
 *
 * ⚠️ 刻意**不带任何 className**：RN 的嵌套 `Text` 从父 `Text` 继承 color / fontSize / fontFamily，
 * 此处一旦写死样式就会把调用点父级的样式整条压掉。历史上它写的是 `className="font-normal"`，
 * 于是 `<Button variant="up"><Trans>Place Order</Trans></Button>` 的标签色 / 字号 / 字重全部丢失
 * （`Button` 只对字符串 children 套变体样式），实机渲染成绿底黑字 400 字重（SIGLA-548 ①）。
 * 字体族由父级 `font-*` 工具类给出——`src/ui` 原语与各屏的文字都套了，没有裸挂在 `View` 下的
 * `<Trans>`（`Button` 现已给元素 children 补上外层 `Text`）。
 */
export function TransDefaultComponent({
  children,
}: Pick<TransRenderProps, "children">): JSX.Element {
  return <Text>{children}</Text>;
}
