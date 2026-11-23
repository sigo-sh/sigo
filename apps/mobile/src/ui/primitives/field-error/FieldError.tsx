// 自建原语 · 字段错误（SIGLA-1596，ADR-0185）—— 输入框下 / 提交钮上的那行红字：
// 字段校验原因、提交失败摘要、阻断提交的锁定期说明共用一份（此前转账类 sheet 各抄一份 `ErrorLine`、
// outcome 票据一份 `FieldFeedback`，另有约 50 处 `text-short` 手写）。
//
// 判据：带底色框的提示 ⇒ Callout 族；可重试的读失败 ⇒ `StatePanel` / `DegradedNotice`；
// 写失败要带 Display Verbose Errors 技术原因的 ⇒ `platform/errors` 的 `PresentationErrorText`。
import type { ReactNode } from "react";
import { Text } from "react-native";

/**
 * 字号跟着所在表单的密度走（ADR-0186 阶梯档）：
 * - `sm`（caption）—— 下单票据等紧凑表单；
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
  /** 文案（`<Trans>` 亦可）。 */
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
      className={`font-normal text-short ${SIZE_TEXT[size]} ${centered ? "text-center" : ""} ${className ?? ""}`}
    >
      {children}
    </Text>
  );
}
