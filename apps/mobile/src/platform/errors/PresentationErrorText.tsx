// 写失败错误的原生渲染件（SIGLA-501）—— 壳级横切：签名 / 授权与资金写失败两条路径共用一份。
//
// 契约本体（allowlist / 净化 / 限长 / unknown 处理）住在 `@sigla/trade-settings` 的 React-free 投影里，
// 两壳同源；本文件只负责 RN 渲染，不复制任何安全规则，也不自建第二个偏好 state 或 storage key。
//
// `summary` 由调用方按各自业务分类给出（已本地化、恒非空），`detail` 是投影产出的技术原因常量——
// 只在 Display Verbose Errors 为 ON 且命中 allowlist 时存在，OFF 时该 `<Text>` 根本不挂载。
import type { ComponentProps } from "react";
import { Text, View } from "react-native";

import { usePresentationError } from "@sigla/trade-settings";

import { FieldError } from "../../ui";

export function PresentationErrorText({
  summary,
  cause,
  size,
  centered,
  className,
  testID,
}: {
  readonly summary: string;
  readonly cause: unknown;
  /** 摘要行走 `FieldError`（红字单门）：字号档与居中透传；详情行恒为次级弱化样式。 */
  readonly size?: ComponentProps<typeof FieldError>["size"];
  readonly centered?: boolean;
  /** 只收布局类（外边距 / 宽度），落在外层容器上。 */
  readonly className?: string;
  /** 摘要行的 testID；详情行派生为 `${testID}-detail`（同 `Toggle` 的 `${testID}-on|off` 惯例），
   *  这样同屏挂两个实例时两行都仍然可唯一寻址。 */
  readonly testID?: string;
}) {
  const error = usePresentationError({ summary, cause });

  return (
    <View className={className}>
      <FieldError testID={testID} size={size} centered={centered}>
        {error.summary}
      </FieldError>
      {error.detail !== undefined && (
        <Text
          testID={testID === undefined ? undefined : `${testID}-detail`}
          className="mt-1 text-caption leading-[15px] text-text-3"
        >
          {error.detail}
        </Text>
      )}
    </View>
  );
}
