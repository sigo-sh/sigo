/**
 * OtherAccountsNotice — 「你在别处还有钱」的告知（选项 C，票 07 / ADR-0066 决策 1）。
 *
 * 🔴 **这不是假想场景，有活证据**（findings §3.2）：真实钱包 `0x7FEA6971…` 同时持有
 * **Gnosis Safe 10.00 pUSD** 与 **legacy UUPS 1.91 pUSD** 两个已激活账户，而官方
 * `resolveRequestedWallet` 只会返回后者 ⇒ **不做本组件，这位用户登录 Sigla 会看到 1.91，
 * 而他实际有 11.91。他会认为 Sigla 弄丢了他的钱。**
 *
 * **为什么只告知、不支持**：三选一里，A（永远用默认账户）的失败模式是**静默的**，与「传错地址
 * 静默丢钱」同病；B（全支持 type-1/2/3 三套签名）成本暴涨，而我们连**一套**（type-3）都还没跑通
 * （Phase-2b）——拿没验证的叠没验证的。**C = 检测便宜（纯推导 + 链上只读）、支持昂贵 ⇒ 先交付
 * 便宜且能防事故的那半**，并把「有多少用户真的有历史资金」变成可观测数据，据此再决定 B 值不值得做。
 *
 * 三句话必须都说到（PRD user story 8）：**多少钱** + **在哪种钱包/哪个地址** + **本期不能下单**；
 * 且必须说清**钱没丢**、给出去向。干净的新用户**不触发任何告知**（`otherFunded` 为空即不渲）。
 */
import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { Info } from "lucide-react";

import type { PolymarketWalletKind, PredictionAccount } from "@sigla/prediction";
import { formatCapacityQuote, shortenAddress } from "@sigla/shared-kernel";

/**
 * 钱包类型的用户可读名。**用官方的说法**（用户在 polymarket.com 上见到的就是这些词），
 * 别自造术语——这行字的用途是让用户能去那边找到自己的钱。
 */
function WalletKindLabel({ kind }: { readonly kind: PolymarketWalletKind }): ReactElement {
  switch (kind) {
    case "eoa":
      return <Trans>your wallet itself</Trans>;
    case "poly-proxy":
      return <Trans>an older email/social account</Trans>;
    case "gnosis-safe":
      return <Trans>an older browser-wallet account</Trans>;
    case "deposit-wallet-uups":
    case "deposit-wallet-beacon":
      return <Trans>another deposit account</Trans>;
  }
}

export function OtherAccountsNotice({
  accounts,
}: {
  /** `PredictionAccountSet.otherFunded` —— 空数组即不渲（新用户零认知负担）。 */
  readonly accounts: readonly PredictionAccount[];
}): ReactElement | null {
  if (accounts.length === 0) return null;

  return (
    <div className="bg-card border-border rounded-container flex flex-col gap-2.5 border p-4">
      <div className="text-foreground text-body flex items-center gap-2 font-bold">
        <Info className="size-[15px] shrink-0" />
        <Trans>You have funds in other Polymarket accounts</Trans>
      </div>

      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {accounts.map((account) => (
          <li key={account.address} className="text-muted-foreground text-label">
            <Trans>
              <span className="text-foreground font-mono font-semibold">
                {formatCapacityQuote(account.pusdBalance)} pUSD
              </span>{" "}
              in <WalletKindLabel kind={account.wallet.kind} /> (
              <span className="font-mono">{shortenAddress(account.address)}</span>)
            </Trans>
          </li>
        ))}
      </ul>

      {/* 🔴 三句都不能省：①「钱没丢」+ 去向（否则用户以为 Sigla 弄丢了）；②「不能用来下单」
          （否则用户以为可用余额更多）；③ **「也不能从这里提现」**——ADR-0082 点亮了 Withdraw 按钮，
          一个亮着的出口配一句只提下单的告知 = 半真，比不做更危险：用户会以为点它就能把这笔钱取走。 */}
      <p className="text-muted-foreground text-label m-0">
        <Trans>
          This money isn&apos;t lost — it&apos;s still yours. Sigla can&apos;t trade with these
          accounts yet, and Withdraw here can&apos;t move them either, so they aren&apos;t counted
          in your balance above. Use polymarket.com to trade or withdraw them.
        </Trans>
      </p>
    </div>
  );
}
