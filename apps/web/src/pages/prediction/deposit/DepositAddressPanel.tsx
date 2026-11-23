/**
 * DepositAddressPanel — 弹窗里回答「**打到哪个地址**」的那一整块：QR + 地址族提示 + 全址 + 一键复制。
 *
 * 🔴 **这是弹窗上唯一一处「可复制的完整地址」**，是刻意的安全约束（findings §7.5）：账户地址与 bridge
 * 地址在自然语言里长得一模一样（都是 42 字符 hex），设计者本人搞错过一次。故账户地址被赶进**默认折叠**
 * 的 `DepositDetails`，且**短址、不可复制** ⇒ 两个裸 hex **不同屏**。
 *
 * 🔴 **地址族提示恒显、不进折叠区**：它是**防丢钱信息**（「别把 Solana 的钱打进 EVM 地址」），不是补充
 * 说明。折叠 = 默认看不见。稿子把 Tokens 放在 Chains 左边、读起来像「币决定地址」，靠的就是这句话消解
 * ——真实模型是**链的地址族唯一决定地址，币只是筛选器**。
 */
import type { ReactElement } from "react";
import CopyToClipboard from "react-copy-to-clipboard";
import { Trans, useLingui } from "@lingui/react/macro";
import { Copy } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import type { BridgeAddress, SupportedChain } from "@sigla/prediction";
import { Button } from "@sigla/uikit/ui/button";
import { useToast } from "@sigla/uikit/ui/sonner";

export function DepositAddressPanel({
  address,
  chain,
}: {
  /** 🔴 **bridge 地址**（「转账到这里」），不是账户地址。类型上已写死。 */
  readonly address: BridgeAddress;
  /** 当前所选链——只用来决定**说什么话**；地址本身由调用方按地址族取好。 */
  readonly chain: SupportedChain | null;
}): ReactElement {
  const { t } = useLingui();
  const { toast } = useToast();

  return (
    <div className="flex flex-col gap-2">
      {/* 二维码给手机钱包扫。白底 + 静区是**扫码可靠性要求**不是配色选择：暗色主题下直接渲深色码
          会让多数钱包扫不出。中心**不挖 logo**——挖洞要把纠错等级提到 H 才安全，而它是纯装饰、
          这是金额路径。 */}
      <div className="flex justify-center py-3">
        <div className="rounded-container bg-white p-[15px]">
          <QRCodeSVG value={address} size={160} level="M" />
        </div>
      </div>

      <span className="text-muted-foreground text-label font-semibold">
        <Trans>Your deposit address</Trans>
      </span>
      {/* 恒显的地址族提示（见文件头：不许塞进折叠区）。 */}
      <p className="text-muted-foreground text-label m-0 leading-normal">
        {chain === null || chain.family === "evm" ? (
          <Trans>
            Every EVM chain Polymarket supports — Ethereum, Base, Arbitrum, Polygon and more —
            shares this one address.
          </Trans>
        ) : (
          <Trans>This address only accepts assets sent on {chain.chainName}.</Trans>
        )}
      </p>

      {/* 全址逐字可见——**不缩写**：用户要么扫码、要么复制，缩写的地址两样都办不到，
          却会让人以为可以照抄。 */}
      <code
        data-testid="prediction-deposit-address"
        className="text-foreground bg-fill-2 rounded-container text-label px-3 py-2.5 font-mono leading-5 font-semibold break-all"
      >
        {address}
      </code>

      <CopyToClipboard text={address} onCopy={() => toast.show(t`Address copied`)}>
        <Button
          type="button"
          variant="secondary"
          leftIcon={<Copy className="size-[15px]" />}
          className="rounded-container text-body h-11 w-full font-semibold"
          // 🔴 别写成带插值的 tagged template——React Compiler 降不了，整个组件会静默失去记忆化
          // （ProfileHeader 踩过的同一个坑）。
          aria-label={`${t`Copy deposit address`} ${address}`}
        >
          <Trans>Copy address</Trans>
        </Button>
      </CopyToClipboard>
    </div>
  );
}
