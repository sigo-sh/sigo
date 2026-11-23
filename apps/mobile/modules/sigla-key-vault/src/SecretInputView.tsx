import type { Ref } from "react";
import type { ViewProps } from "react-native";
import { requireNativeView } from "expo";

import { toKeyVaultError } from "./keyVaultError";

// 导入助记词 / 私钥的原生输入 view（SIGLA-1485）：用户在原生文本框里输入 / 粘贴，秘密只住在原生侧——
// 关自动纠错 / 联想 / 输入法学习、无复制剪切入口（只留粘贴）、截屏 / 录屏只得空白（与助记词展示 view 同一套防护）。
// JS 只收「空 / 格式是否合法」两个布尔，提交时调 `stage()` 换一个一次性不透明句柄去 `importMnemonic / importPrivateKey`，
// 原生随即清空输入框。句柄 5 分钟过期、只能用一次。
// iOS 文本框恒为 secure（只给系统键盘，SIGLA-1494），显示 / 隐藏由原生按钮自己切，JS 不知道当前态。

export type SecretInputKind = "mnemonic" | "privateKey";

export interface SecretInputStateEvent {
  nativeEvent: {
    /** 输入框是空的。 */
    empty: boolean;
    /** 格式合法：助记词 = 12 / 15 / 18 / 21 / 24 个 BIP-39 英文词且校验和对；私钥 = 64 位十六进制（`0x` 可选）。 */
    valid: boolean;
  };
}

export interface SecretInputViewHandle {
  /** 把当前输入交给原生暂存、换一次性句柄，并清空输入框。格式不合法 ⇒ `ERR_VAULT_INVALID_MNEMONIC / _PRIVATE_KEY`。 */
  stage(): Promise<string>;
  /** 清空输入框（原生侧清零缓冲）。 */
  clear(): Promise<void>;
}

export interface SecretInputViewProps extends ViewProps {
  kind: SecretInputKind;
  placeholder: string;
  textColor: string;
  placeholderColor: string;
  surfaceColor: string;
  /** iOS 原生显示 / 隐藏按钮的读屏名（当前隐藏 ⇒ 读 `revealLabel`，当前显示 ⇒ 读 `concealLabel`）。切换态只在原生，JS 不收。 */
  revealLabel: string;
  concealLabel: string;
  onInputState?: (event: SecretInputStateEvent) => void;
  ref?: Ref<SecretInputViewHandle>;
}

interface NativeSecretInputHandle {
  stage(): Promise<string>;
  clear(): Promise<void>;
}

const NativeSecretInputView = requireNativeView<
  Omit<SecretInputViewProps, "ref"> & { ref?: Ref<NativeSecretInputHandle> }
>("SiglaKeyVault", "SecretInputView");

export function SecretInputView({ ref, ...props }: SecretInputViewProps) {
  return (
    <NativeSecretInputView
      {...props}
      ref={(native: NativeSecretInputHandle | null) => {
        const handle: SecretInputViewHandle | null =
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
        else if (ref) (ref as { current: SecretInputViewHandle | null }).current = handle;
      }}
    />
  );
}
