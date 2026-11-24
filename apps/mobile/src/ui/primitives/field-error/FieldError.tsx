// 字段错误 —— 输入框下 / 提交钮上的那行红字：字段校验原因、提交失败摘要共用一份。
// 带底色框的提示属反馈组件；可重试的读取失败另走状态组件。
import type { ReactNode } from "react";
import { Text } from "react-native";

/**
 * 字号跟着所在表单的密度走：
 * - `sm`（caption）—— 紧凑表单；
 * - `md`（label，默认）—— sheet / 资金表单；
 * - `lg`（body）—— 钱包 / 账户的全屏表单。
 */
type FieldErrorSize = "sm" | "md" | "lg";

const SIZE_TEXT: Record<FieldErrorSize, string> = {
  sm: "text-caption",
  md: "text-label",
  lg: "text-body",
};

interface FieldErrorProps {
  /** 文案。 */
  readonly children: ReactNode;
  readonly size?: FieldErrorSize;
  /** 居中（挂在整宽提交钮上下时）；默认左对齐贴字段。 */
  readonly centered?: boolean;
  readonly testID?: string;
  /** 只收布局类（外边距 / 宽度），不覆盖颜色、字号与内边距。 */
  readonly className?: string;
}

export function FieldError({
  children,
  size = "md",
  centered = false,
  testID,
  className,
}: FieldErrorProps) {
  // 错误句出现即播报（iOS 认 alert 角色、Android 认 live region）；polite 不打断正在输入的读屏。
  return (
    <Text
      testID={testID}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      className={`text-destructive font-normal ${SIZE_TEXT[size]} ${centered ? "text-center" : ""} ${className ?? ""}`}
    >
      {children}
    </Text>
  );
}
