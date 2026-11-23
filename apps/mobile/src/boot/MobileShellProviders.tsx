// 壳级 provider 组合根——包住 `RootLayout` 整棵树的那一层。
//
// 为什么单独一个文件而不是直接写进 `RootLayout`：那棵 provider 树已经顶到 JSX 嵌套上限
// （react-doctor `jsx-max-depth`，14 层），在 `RootLayout` 里再加一层就越界。这里是 react-doctor
// 自己给的解法（「Pull deeply nested JSX into smaller components」）。
//
// 住这里的 provider 判据：**不参与业务 context、只装原生桥或运行时依赖**。要读 I18n / Query /
// 账户 / 主题 / 写意图的东西一律不准上提到这一层——它们必须留在 `RootLayout` 里主题变量根的**里面**
// （理由见 `RootLayout` 内各段注释）。
import type { ReactNode } from "react";
import { KeyboardProvider } from "react-native-keyboard-controller";

import { MobileRuntimeProvider } from "./MobileRuntimeProvider";

export function MobileShellProviders({ children }: { readonly children?: ReactNode }) {
  return (
    <MobileRuntimeProvider>
      {/* 键盘避让底座（SIGLA-639，承 SIGLA-618 裁决）：`FormScrollView` 必须在本 Provider 之内
          才拿得到键盘 worklet 事件。
          🔴 **只治非-sheet 的全屏表单**：原生 sheet（ADR-0233）内的避让归原生 sheet 自己（`SheetScrollView`
          登记的 scrollable 随键盘滚到聚焦框），sheet 内一行 keyboard-controller 都不接，免得双重避让。
          两个 Android-only prop 照上游 #984 / #615 的预防建议显式给出（edge-to-edge 下的 padding 偏移）。 */}
      <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
        {children}
      </KeyboardProvider>
    </MobileRuntimeProvider>
  );
}
