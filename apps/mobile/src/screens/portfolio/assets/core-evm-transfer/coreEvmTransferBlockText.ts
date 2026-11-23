// EVM ⇄ Core 入口闸挡下的原因文案（SIGLA-1068）——详情 sheet 按钮下的说明与划转 sheet 的终态说明共用。
// 前四条逐字取 web 余额行 `TransferBalanceControl`；`disabled` 只在 kill switch 关闭时出现，web 那条
// 「available on testnet after connecting a master wallet」已不符合两网同开的现状，mobile 不沿用。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { CoreEvmTransferBlock } from "./useCoreEvmTransferEntry";

export function coreEvmTransferBlockText(i18n: I18n, reason: CoreEvmTransferBlock): string {
  switch (reason) {
    case "disabled":
      return i18n._(msg`HyperEVM transfers are unavailable right now`);
    case "metadataUnavailable":
      return i18n._(msg`Transfer metadata is unavailable`);
    case "unlinked":
      return i18n._(msg`Token is not linked to HyperEVM`);
    case "invalidMetadata":
      return i18n._(msg`Token transfer metadata is invalid`);
    case "gasBalanceUnavailable":
      return i18n._(msg`HyperEVM HYPE gas balance is unavailable`);
  }
}
