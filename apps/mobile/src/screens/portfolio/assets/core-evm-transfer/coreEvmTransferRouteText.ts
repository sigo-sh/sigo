// EVM ⇄ Core 划转的路线说明（表单与 Flow 阶段页共用）。
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import type { CoreEvmTransferDirection } from "@sigla/funds";

import { platformRuntime } from "../../../../boot/platformRuntime";

export function coreEvmTransferRouteText(i18n: I18n, direction: CoreEvmTransferDirection): string {
  const chainId = platformRuntime.network.getHyperEvmChainId();
  return direction === "coreToEvm"
    ? i18n._(msg({ message: `HyperCore Spot → HyperEVM ${ph({ chainId })}` }))
    : i18n._(msg({ message: `HyperEVM ${ph({ chainId })} → HyperCore Spot` }));
}
