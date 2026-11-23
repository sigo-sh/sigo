import type { Ref } from "react";
import type { ViewProps } from "react-native";
import { requireNativeView } from "expo";

import { toKeyVaultError } from "./keyVaultError";

// 云备份密码的原生输入 view（SIGLA-1486）：密码只住在原生安全文本框与暂存里，JS 只收强度档与布尔，提交时调 `stage()` 换
// 一次性不透明句柄去 `enableCloudBackup / restoreCloudBackups`，原生随即清空输入框。句柄 5 分钟过期、只能用一次。
// - `create`：密码 + 确认两框；强度由原生 Rust（≥ 9 字符 + zxcvbn ≥ 3，同封装时的判官）逐键评估。
// - `enter`：一框，非空即可提交。
// 原生不量自身高度：调用方用 `passwordInputHeight(mode)` 定高（常量与两端原生逐一对应）。

const FIELD_HEIGHT = 52;
const GAP = 12;

export type PasswordInputMode = "create" | "enter";

/** `create` 模式的状态；`enter` 模式只有 `empty` / `valid`。 */
export interface PasswordInputState {
  empty: boolean;
  valid: boolean;
  /** ≥ 9 字符。 */
  longEnough?: boolean;
  /** zxcvbn 强度档 0–4（强度条用）。 */
  score?: number;
  /** 满足策略（够长且 score ≥ 3）。 */
  strong?: boolean;
  confirmEmpty?: boolean;
  /** 确认框非空且与密码一致。 */
  matches?: boolean;
}

export interface PasswordInputViewHandle {
  /** 当前密码 → 一次性句柄，并清空输入框。不合法 ⇒ `ERR_VAULT_WEAK_PASSWORD` / `ERR_VAULT_INVALID_REQUEST`。 */
  stage(): Promise<string>;
  clear(): Promise<void>;
}

export interface PasswordInputViewProps extends ViewProps {
  mode: PasswordInputMode;
  placeholder: string;
  /** `create` 模式第二框的占位。 */
  confirmPlaceholder?: string;
  textColor: string;
  placeholderColor: string;
  surfaceColor: string;
  onPasswordState?: (event: { nativeEvent: PasswordInputState }) => void;
  ref?: Ref<PasswordInputViewHandle>;
}

interface NativePasswordInputHandle {
  stage(): Promise<string>;
  clear(): Promise<void>;
}

const NativePasswordInputView = requireNativeView<
  Omit<PasswordInputViewProps, "ref"> & { ref?: Ref<NativePasswordInputHandle> }
>("SiglaKeyVault", "PasswordInputView");

export function passwordInputHeight(mode: PasswordInputMode): number {
  return mode === "create" ? FIELD_HEIGHT * 2 + GAP : FIELD_HEIGHT;
}

export function PasswordInputView({ ref, ...props }: PasswordInputViewProps) {
  return (
    <NativePasswordInputView
      {...props}
      ref={(native: NativePasswordInputHandle | null) => {
        const handle: PasswordInputViewHandle | null =
          native === null
            ? null
            : {
                // 原生 reject 统一收敛成 KeyVaultError（与模块函数同一码表）。
                stage: () =>
                  native.stage().catch((error: unknown) => {
                    throw toKeyVaultError(error);
                  }),
                clear: () => native.clear(),
              };
        if (typeof ref === "function") ref(handle);
        else if (ref) (ref as { current: PasswordInputViewHandle | null }).current = handle;
      }}
    />
  );
}
