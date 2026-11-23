/**
 * ProfileHeader — 该 `PredictionAccount` 的地址 + 一键复制 + 装饰头像。
 *
 * **刻意的缺席**（ADR-0065 Addendum 6 I-11 + CONTEXT.md §Phase-2c 缺席表，别当漏做）：
 * - **handle「forsigner」不做**——源是 Gamma profiles（ADR-0065 标 defer），**具体人名编不得**。
 * - **Settings 按钮不做**——稿里无 handler、无目标。
 * - 渐变头像**作装饰保留**（不声称是抓来的头像 ⇒ `aria-hidden`）。
 *
 * ✅ **Withdraw 按钮已加**（ADR-0082）：一个只能进不能出的产品在用户心里就是不可信的——新用户在决定
 * 充第一笔钱时会先找出口。**次要样式**（Deposit 保持主色）：页面仍告诉新用户「先充值」是首要动作，
 * 而老用户能一眼找到出口。
 *
 * ✅ **Deposit 按钮已加**（票 04）：当年不做的理由是「无桥；壳里现成的是 **HL 的桥**（另一条链、
 * 另一个资产）」——**现在 Polymarket 自己的桥通了**（零签名，13 链）。
 * ⚠️ 它**不复用** `@sigla/funds` 的 Universal Deposit Flow：那条不变量本就只辖 HL，
 * per-venue funding 见 ADR-0066 决策 3。
 * ✅ **就地开窗、不再跳整页**（ADR-0081）：点它不该把用户正在看的持仓列表换掉——充值是十几秒的
 * 旁支动作，不是一次主干导航。按钮同时升为**主色**（贴稿：新用户一眼看出「先充值」是首要动作）。
 *
 * ⚠️ 这里显示的地址是 **`PredictionAccount`**（DEV 覆盖生效时就是被覆盖的那个只读地址）。
 * 但 **Deposit 按钮与它无关**：弹窗读的是 `useMasterAddress`（**你自己的**钱包），
 * 自己解析自己的收款账户、并在窗内写明钱会落到哪个账户 ⇒ **覆盖态下照样渲**。
 *
 * 📌 **这里曾经写成「覆盖态下不渲」，是个错**：理由写的是「那个账户不是当前用户的，往它充值毫无
 * 意义」——把「这页显示的是别人的数据」和「你不能充值」混为一谈了。而 `POLYMARKET_DEBUG_ADDRESS`
 * 是 repo **默认 dev 配置**就带的 ⇒ 那条件把充值入口对**每一个开发者**都藏了起来（大佬现场撞上）。
 * 生产从不受影响（覆盖是 DEV-only），所以这纯粹是拿可发现性换了一个并不存在的混淆。
 */
import type { ReactElement } from "react";
import CopyToClipboard from "react-copy-to-clipboard";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowDownToLine, ArrowUpFromLine, Copy } from "lucide-react";

import { shortenAddress } from "@sigla/shared-kernel";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { useToast } from "@sigla/uikit/ui/sonner";

import { PredictionDepositDialog } from "../PredictionDepositDialog";
import { PredictionWithdrawDialog } from "./withdraw/PredictionWithdrawDialog";

export function ProfileHeader({
  account,
  isDebugOverride,
}: {
  readonly account: string;
  readonly isDebugOverride: boolean;
}): ReactElement {
  const { t } = useLingui();
  const { toast } = useToast();

  return (
    // `data-testid` 是**判据本身**：本页顶部的 `PredictionNav` 也有一个 Deposit（A-15.5 的全局入口），
    // 按名字定位会同时命中两个 ⇒ 账户操作区这一份必须能被单独指名（e2e strict mode 当场红过）。
    <div className="flex flex-wrap items-center gap-3.5" data-testid="prediction-profile-header">
      {/* 装饰性渐变块——**不声称**是这个地址的头像（我们没有头像源）。
          稿子的 `#34E29B → #3B9EFF → #8B8CFC` 走 token 而非写死 hex（ADR-0061：token 优先于像素）：
          绿(chart-5) → 蓝(chart-1) 同为稿子的冷色渐变意图，且随 light/dark 主题自适应。 */}
      <span
        aria-hidden
        className="from-chart-5 via-chart-1 to-chart-1/60 rounded-surface size-[54px] shrink-0 bg-gradient-to-br"
      />
      <div className="flex min-w-0 flex-col gap-1">
        <CopyToClipboard text={account} onCopy={() => toast.show(t`Copied`)}>
          <Button
            type="button"
            variant="ghost"
            size="small"
            rightIcon={<Copy className="size-[13px]" />}
            className="text-muted-foreground hover:text-foreground text-label h-auto w-fit gap-1.5 px-0 font-mono font-semibold"
            // 🔴 **别写成 `t`Copy address ${account}`**——带插值的 tagged template
            // React Compiler 降不了（BuildHIR「Handle tagged template with interpolations」），
            // 整个组件会**静默失去自动记忆化**。无插值的 `t` + 普通模板串拼接是等价且安全的写法。
            aria-label={`${t`Copy address`} ${account}`}
          >
            {shortenAddress(account)}
          </Button>
        </CopyToClipboard>
        {isDebugOverride && (
          // DEV 覆盖生效时必须说清：屏幕上这些数字**不是当前登录用户的**，是被覆盖的那个地址的。
          // 没有这行，一个真实的空账户和一个 whale 的覆盖在视觉上无从分辨。
          <Badge variant="secondary" color="orange" className="w-fit">
            <Trans>Debug address override</Trans>
          </Badge>
        )}
      </div>

      {/* 充值/提现动的都是**你自己的**账户，与上面显示的（可能被 DEV 覆盖的）只读地址无关 ⇒ 恒渲，见文件头。 */}
      <div className="ml-auto flex items-center gap-2">
        <PredictionDepositDialog
          trigger={
            <Button type="button" variant="primary" size="large" leftIcon={<ArrowDownToLine />}>
              <Trans>Deposit</Trans>
            </Button>
          }
        />
        <PredictionWithdrawDialog
          trigger={
            <Button type="button" variant="secondary" size="large" leftIcon={<ArrowUpFromLine />}>
              <Trans>Withdraw</Trans>
            </Button>
          }
        />
      </div>
    </div>
  );
}
