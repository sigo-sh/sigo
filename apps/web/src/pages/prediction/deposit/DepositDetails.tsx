/**
 * DepositDetails — 弹窗底部的折叠区：五行**全部可证实**的事实。
 *
 * 🔴 **默认折叠既是信息密度、也是安全约束**：这里的 `Credited to` 与上面的收款地址都是 42 字符 hex、
 * 长得一模一样，默认折叠保证**两个裸 hex 不同屏**（findings §7.5：设计者本人搞错过一次）。
 * 且账户地址是**短址、不可复制、灰色小字**——它是一条**核对信息**，不是一条**收款指令**。
 *
 * 🔴 **不显示任何滑点 / 价格影响百分比**（稿子那行 `Price impact: 0.00% / < 0.25%`）：bridge **没有任何
 * 报价 endpoint**，稿里那几个数是按币种类别写死的启发式。**编一个金额相关的数字就是对用户撒谎**
 * ⇒ 折叠壳留下、内容全换成事实，标题改为 `Deposit details`（ADR-0081 决策 7）。
 */
import type { ReactElement, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";
import { ChevronDown, Info } from "lucide-react";

import type { PredictionAccount } from "@sigla/prediction";
import { formatOfficialQuote, shortenAddress } from "@sigla/shared-kernel";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@sigla/uikit/ui/collapsible";

export function DepositDetails({
  account,
  minCheckoutUsd,
}: {
  readonly account: PredictionAccount;
  /** 该链最小充值额（**实时来自 API**——文档在这栏是错的）；链未定 → null ⇒ 不渲那一行。 */
  readonly minCheckoutUsd: BigNumber | null;
}): ReactElement {
  return (
    <Collapsible className="bg-fill-2 rounded-container overflow-hidden">
      <CollapsibleTrigger className="group text-muted-foreground text-body flex h-11 w-full cursor-pointer items-center justify-between px-3.5 font-medium">
        <span className="inline-flex items-center gap-2">
          <Info className="size-[15px]" />
          <Trans>Deposit details</Trans>
        </span>
        <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>

      <CollapsibleContent className="px-3.5 pt-0.5 pb-3">
        {minCheckoutUsd !== null && (
          <DetailRow
            label={<Trans>Minimum</Trans>}
            value={`$${formatOfficialQuote(minCheckoutUsd)}`}
          />
        )}
        {/* 🔴 到账资产是 **pUSD**（稿子写的是「USDC on Sigla」——Sigla 不托管任何资产）。
            这句必须有地方说清，否则用户会问「我明明打的 USDT，为什么余额叫 pUSD」。 */}
        <DetailRow label={<Trans>You receive</Trans>} value="pUSD" />
        {/* 短址、不可复制、灰色小字——核对信息，不是收款指令（见文件头）。 */}
        <DetailRow label={<Trans>Credited to</Trans>} value={shortenAddress(account.address)} />
        <DetailRow
          label={<Trans>Conversion</Trans>}
          // 只说「谁来换」，**不报价**——我们拿不到任何报价（见文件头）。
          value={<Trans>Handled by the bridge</Trans>}
        />
        <DetailRow label={<Trans>Network fee</Trans>} value={<Trans>Paid by your wallet</Trans>} />

        {!account.deployed && (
          // 合约部署与充值有效性是两件事：只有受支持且达到最低额的充值才能入账。
          // ⚠️ 也别写成「下第一单时自动部署」：部署是 **Enable Trading 的第一步**
          // （`PREDICTION_SETUP_STEPS = ["deploy", "approve"]`，ADR-0067），要用户显式签一次。
          <p className="text-muted-foreground text-label m-0 pt-2 leading-normal">
            <Trans>
              Your Polymarket account contract isn&apos;t deployed yet. A supported deposit that
              meets the minimum can still be credited to this address, but you cannot trade until
              you complete Enable Trading, which deploys the account.
            </Trans>
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

function DetailRow({
  label,
  value,
}: {
  readonly label: ReactElement;
  readonly value: ReactNode;
}): ReactElement {
  return (
    <div className="text-label flex items-center justify-between gap-3 py-[5px]">
      <span className="text-muted-foreground font-medium">{label}</span>
      <span className="text-foreground truncate font-semibold">{value}</span>
    </div>
  );
}
