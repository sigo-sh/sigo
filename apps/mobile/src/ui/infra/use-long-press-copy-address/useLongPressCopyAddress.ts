import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { checksumAddress, shortenAddress, type Address } from "@sigla/shared-kernel";

import { notify } from "../../../platform/feedback/feedback";
import { useCopy } from "../use-copy/useCopy";

/**
 * 账户身份块的长按快捷复制（头部身份块 · 切换 sheet 账户行）：点按留给切换，长按复制 checksum 地址。
 * 长按不可见，故不做原位反馈，改发 toast 并带短地址确认复制了哪一个；sheet 开着时也立即显示。
 * 读屏用户的双击按住即长按，`accessibilityHint` 告知有这条路径。
 */
export function useLongPressCopyAddress(address: Address): {
  readonly onLongPress: () => void;
  readonly accessibilityHint: string;
} {
  const { i18n, t } = useLingui();
  const { copy } = useCopy();
  return {
    onLongPress: () => {
      const value = checksumAddress(address);
      copy(value);
      const short = shortenAddress(value);
      notify(
        i18n._(
          msg({
            message: `Address copied: ${ph({ address: short })}`,
            comment: "Toast after long-pressing an account to copy its wallet address.",
          }),
        ),
        "success",
        { whileSheetOpen: "show" },
      );
    },
    accessibilityHint: t`Long press to copy address`,
  };
}
