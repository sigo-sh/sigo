import type { ReactElement } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";
import { ArrowLeftRight, ChevronDown, Info, Minus, Plus } from "lucide-react";

import {
  useLiveProbability,
  usePredictionOrderTicket,
  type PredictionOrderSubmission,
  type PredictionOrderTicketBalance,
  type PredictionOrderType,
} from "@sigla/prediction";
import { formatCents, priceToCents } from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { Input } from "@sigla/uikit/ui/input";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { submitToast } from "@sigla/uikit/ui/submit-toast";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@sigla/uikit/ui/tooltip";

import { usePolygonWalletClient } from "@/account";
import { useHyperliquidAuth, useOpenLoginDialog } from "@/platform/auth";

import { PredictionDepositDialog } from "../../PredictionDepositDialog";
import { PredThumb } from "../../PredThumb";
import { formatTicketPreviewUsd, ticketBalanceView } from "../predictionDetailViewModel";
import { EnableTradingModal } from "./EnableTradingModal";
import { PredictionGateCTA } from "./PredictionGateCTA";

/** 数量步进档（作用于当前单位；按钮文案本就不带单位）。 */
const AMOUNT_STEPS = ["-10", "-100", "10", "100"] as const;

/** builderCode 是公开归因配置；缺失仍可下单，但会丢 builder fee。 */
const BUILDER_CODE: string | undefined = (() => {
  const raw: unknown = import.meta.env["VITE_POLYMARKET_BUILDER_CODE"];
  const code = typeof raw === "string" && raw.trim() !== "" ? raw.trim() : undefined;
  if (import.meta.env.DEV && code === undefined) {
    console.warn(
      "[prediction] VITE_POLYMARKET_BUILDER_CODE is missing — orders will carry no builder attribution (lost builder fee).",
    );
  }
  return code;
})();

/**
 * 票据的一侧 —— **label-agnostic**：`label` 是任意字符串（经典预测 `"Yes"`/`"No"`，将来体育可为队名 /
 * `"Over"`/`"Under"`），配色靠 `tone` 由调用方给，**不从 label 猜**（CONTEXT.md §isYesNo：靠 index /
 * 靠名字猜侧 = 静默买反侧）。
 *
 * `tone` 分两族（ADR-0139 §10）：`"yes"`/`"no"` 是二元结果，恒定不随冷暖轴翻转；`"long"`/`"short"`
 * 是真实价格方向（Up/Down 类市场），跟随冷暖轴。调用方按 `isYesNo` 选族，本组件只管渲染。
 */
export interface TicketSide {
  /** clobTokenId = 下单主键 + 实时价 / tick 的 key。 */
  readonly tokenId: string;
  readonly label: string;
  /** REST 快照价（$/share）；面板自订实时价覆盖。 */
  readonly price: BigNumber;
  readonly tone: "yes" | "no" | "long" | "short";
}

/**
 * `TicketSide.tone` → 语义色类三态（静置淡底 / 静置字色 hover / 选中实底 + 实底上的字）。
 * 涨跌实底上的字走 on-fill（SIGLA-1572）；Yes/No 结果色是另一组槽，不在该票范围。
 */
const TICKET_SIDE_TONE_CLASSES = {
  yes: {
    idle: "bg-outcome-yes/15 text-outcome-yes hover:bg-outcome-yes/25",
    active: "bg-outcome-yes hover:bg-outcome-yes/90 text-white",
  },
  no: {
    idle: "bg-outcome-no/15 text-outcome-no hover:bg-outcome-no/25",
    active: "bg-outcome-no hover:bg-outcome-no/90 text-white",
  },
  long: {
    idle: "bg-long/15 text-long hover:bg-long/25",
    active: "bg-long hover:bg-long/90 text-on-fill",
  },
  short: {
    idle: "bg-short/15 text-short hover:bg-short/25",
    active: "bg-short hover:bg-short/90 text-on-fill",
  },
} as const satisfies Record<TicketSide["tone"], { idle: string; active: string }>;

/** CTA 大按钮的纯色底 + 底上的字（无 hover，与上面的三态 hover 变体分开维护）。 */
const TICKET_SOLID_BG_CLASS = {
  yes: "bg-outcome-yes text-white",
  no: "bg-outcome-no text-white",
  long: "bg-long text-on-fill",
  short: "bg-short text-on-fill",
} as const satisfies Record<TicketSide["tone"], string>;

interface PredictionTicketProps {
  readonly title: string;
  readonly imageUrl: string | null;
  /** 副标题（multi 事件的候选名；binary 无 → null 省略）。 */
  readonly subtitle: string | null;
  /** 恰两侧（`PredictionMarket` 恒为二元盘）。 */
  readonly sides: readonly [TicketSide, TicketSide];
  readonly activeTokenId: string;
  readonly onSelectSide: (tokenId: string) => void;
}

/**
 * PredictionTicket —— Prediction 下单票据的 Web renderer。
 *
 * draft、账户、余额、tick、setup 与提交都来自 `usePredictionOrderTicket`；本组件只做平台 adapter、
 * i18n、toast 与 JSX。仍刻意缺席：
 * - **Sell 禁用**：卖 = 卖手里的 outcome token，需持仓（My Predictions 是 Phase-2）。
 * - **无 Max 按钮**（📌 旧理由「Max 的唯一语义是买入力，无身份时填什么都是假数字」**已失效**——
 *   买入力现在就显示在上面那行）。现在的 defer 理由是它的语义比看起来贵：① 单位会翻，`cash` 档
 *   Max = 余额本身，`shares` 档 = 余额 ÷ 价格，而 market 单的「价格」根本不是一个数（得拿余额走一遍
 *   盘口深度，算出的是估算值却长得像确定数）；② 填满即触边界，最容易撞上 `/balance-allowance`
 *   **是缓存不是链上真相**这个已知坑。值得单独一票认真做，别顺手加。
 */
export function PredictionTicket({
  title,
  imageUrl,
  subtitle,
  sides,
  activeTokenId,
  onSelectSide,
}: PredictionTicketProps): ReactElement {
  const [firstSide, secondSide] = sides;
  // 两侧各订自己的实时价（固定两侧 → hook 调用数恒定）；未到价回退 REST 快照。
  const firstLive = useLiveProbability(firstSide.tokenId);
  const secondLive = useLiveProbability(secondSide.tokenId);
  const priced = [
    { side: firstSide, price: firstLive ?? firstSide.price },
    { side: secondSide, price: secondLive ?? secondSide.price },
  ];
  const active = priced.find((p) => p.side.tokenId === activeTokenId) ?? priced[0]!;

  const { masterWallet } = useHyperliquidAuth();
  const wallet = usePolygonWalletClient();
  const openLoginDialog = useOpenLoginDialog();
  const ticket = usePredictionOrderTicket({
    owner: masterWallet?.address,
    tokenId: active.side.tokenId,
    marketPrice: active.price,
    wallet,
    builderCode: BUILDER_CODE,
  });
  const draft = ticket.draft;

  const isLimit = draft.orderType === "limit";
  const activeTone = active.side.tone;
  const { t } = useLingui();

  const submissionMessage = (result: PredictionOrderSubmission): string => {
    if (result.kind === "placed") return t`Order placed.`;
    if (result.kind === "failed") {
      return result.reason === "chainSwitchFailed"
        ? t`Switch your wallet to the Polygon network to place orders.`
        : t`Order failed. Please try again.`;
    }
    switch (result.reason) {
      case "insufficientBalance":
        return t`Not enough balance for this order. Add funds and try again.`;
      case "approvalNotSynced":
        return t`Your trading approval isn't synced yet. Please try again in a moment.`;
      case "balanceOrApproval":
        return t`Order couldn't be placed. Check your balance and that setup finished, then try again.`;
      case "invalidPrice":
        return t`The market's tick size changed. Review the updated limit price and try again.`;
      case "setupRequired":
        return t`Trading setup changed. Complete setup and try again.`;
      case "unsupportedAccount":
      case "unknown":
        return t`Order failed. Please try again.`;
    }
  };

  const onBuy = (): void => {
    const action = ticket.primaryAction;
    if (action.kind !== "submit" || action.run === null) return;
    void submitToast({
      loading: t`Placing your order…`,
      run: action.run,
      resolve: (result) =>
        result.kind === "placed"
          ? { tone: "success", message: submissionMessage(result) }
          : { tone: "error", message: submissionMessage(result) },
    });
  };

  return (
    <section className="bg-card rounded-container sticky top-0 flex flex-col gap-3 p-4">
      {/* market 头 */}
      <div className="flex items-center gap-3">
        <PredThumb imageUrl={imageUrl} />
        <div className="min-w-0">
          <div className="text-foreground text-body line-clamp-2 leading-tight font-bold">
            {title}
          </div>
          {subtitle !== null && (
            <div className="text-muted-foreground text-label mt-0.5 font-semibold">{subtitle}</div>
          )}
        </div>
      </div>

      {/* 买/卖 + 订单类型 */}
      <div className="flex items-center justify-between gap-2.5">
        <Tabs value="buy">
          <TabsList variant="line">
            <TabsTrigger value="buy" className="text-body-lg font-bold">
              <Trans>Buy</Trans>
            </TabsTrigger>
            {/* 卖需持仓（Phase-2「My Predictions」）——禁用并说明，不给死按钮 */}
            <Tooltip>
              <TooltipTrigger asChild>
                <TabsTrigger value="sell" disabled className="text-body-lg font-bold">
                  <Trans>Sell</Trans>
                </TabsTrigger>
              </TooltipTrigger>
              <TooltipContent>
                <Trans>Selling requires an open position.</Trans>
              </TooltipContent>
            </Tooltip>
          </TabsList>
        </Tabs>
        <OrderTypeMenu value={draft.orderType} onChange={draft.setOrderType} />
      </div>

      {/* 买入力 —— 贴在选边**之前**（稿子的意图：spending power is visible before picking a side）。 */}
      <TicketBalanceRow balance={ticket.balance} />

      {/* 两侧（label-agnostic：显示 label + 该侧真实 token 价，No 非 1−Yes 补数） */}
      <div className="flex gap-2">
        {priced.map(({ side, price }) => {
          const on = side.tokenId === active.side.tokenId;
          return (
            <Button
              key={side.tokenId}
              onClick={() => onSelectSide(side.tokenId)}
              // 选中态此前只由配色表达 ⇒ 读屏用户与自动化都读不到。配色不是可访问的状态。
              aria-pressed={on}
              className={cn(
                "text-body-lg h-[46px] flex-1 truncate font-bold",
                on
                  ? TICKET_SIDE_TONE_CLASSES[side.tone].active
                  : TICKET_SIDE_TONE_CLASSES[side.tone].idle,
              )}
            >
              {side.label} {formatCents(priceToCents(price))}
            </Button>
          );
        })}
      </div>

      {/* 限价（仅 limit；步进 = ±1 tick，非写死 1¢——细 tick 市场用 1¢ 步进会挂到网格外被拒） */}
      {isLimit && (
        <div className="flex items-center justify-between gap-2.5">
          <span className="text-muted-foreground text-label font-semibold">
            <Trans>Limit price</Trans>
          </span>
          <div className="bg-fill-2 rounded-container flex h-[34px] items-center gap-1 px-1">
            <Button
              variant="ghost"
              size="small"
              iconOnly
              aria-label={t`Decrease limit price`}
              onClick={() => draft.stepLimit("down")}
            >
              <Minus />
            </Button>
            <Input
              variant="bare"
              size="sm"
              align="center"
              value={draft.limitCentsText}
              onChange={(e) => draft.setLimitCentsText(e.target.value)}
              onBlur={draft.snapLimit}
              inputMode="decimal"
              aria-label={t`Limit price in cents`}
              className="text-body-lg w-[54px] bg-transparent font-mono font-bold"
              suffix={<span className="text-body-lg font-mono font-bold">{"¢"}</span>}
            />
            <Button
              variant="ghost"
              size="small"
              iconOnly
              aria-label={t`Increase limit price`}
              onClick={() => draft.stepLimit("up")}
            >
              <Plus />
            </Button>
          </div>
        </div>
      )}

      {/* 数量 —— 单位随 orderType 翻转：limit 原生 shares（size）；market buy 原生 USDC 金额（amount） */}
      <div className="flex flex-col gap-2">
        <div className="bg-fill-2 rounded-container flex flex-col gap-1.5 px-3.5 py-2.5">
          <Button
            variant="ghost"
            size="small"
            onClick={draft.toggleUnit}
            rightIcon={<ArrowLeftRight />}
            className="text-muted-foreground text-label h-auto self-start p-0 font-semibold hover:bg-transparent"
          >
            {draft.unit === "cash" ? <Trans>Amount</Trans> : <Trans>Shares</Trans>}
          </Button>
          <Input
            variant="bare"
            value={draft.amountText}
            onChange={(e) => draft.setAmountText(e.target.value)}
            placeholder="0"
            inputMode="decimal"
            aria-label={draft.unit === "cash" ? t`Amount in dollars` : t`Number of shares`}
            className="text-display h-auto bg-transparent p-0 font-mono font-bold"
            suffix={
              <span className="text-foreground text-display-sm font-mono font-bold">
                {draft.unit === "cash" ? "$" : <Trans>Shares</Trans>}
              </span>
            }
          />
        </div>
        <div className="flex gap-1.5">
          {AMOUNT_STEPS.map((step) => (
            <Button
              key={step}
              variant="secondary"
              size="small"
              onClick={() => draft.stepAmount(step)}
              className="text-muted-foreground text-label h-[30px] flex-1 font-bold"
            >
              {step.startsWith("-") ? `−${step.slice(1)}` : `+${step}`}
            </Button>
          ))}
        </div>
      </div>

      {/* 过期 —— 仅 limit（FOK/FAK 吃单没有过期概念）；GTC 是当下唯一选项 → 纯文本、不假装可点 */}
      {isLimit && (
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground text-label font-semibold">
            <Trans>Expiration</Trans>
          </span>
          <span className="text-foreground text-label font-bold">
            <Trans>Never</Trans>
          </span>
        </div>
      )}

      {/* 摘要 */}
      <div className="border-border flex flex-col gap-2 border-t pt-2">
        <SummaryRow
          label={
            draft.estimate.estimated ? (
              <Trans>Est. total</Trans>
            ) : (
              <Trans context="order-total">Total</Trans>
            )
          }
          value={formatTicketPreviewUsd(draft.estimate.cost)}
        />
        <SummaryRow
          label={
            <span className="inline-flex items-center gap-1.5">
              {draft.estimate.estimated ? <Trans>Est. to win</Trans> : <Trans>To win</Trans>}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Info className="text-muted-foreground size-3.5" />
                </TooltipTrigger>
                <TooltipContent>
                  <Trans>
                    Each winning outcome token is redeemable for $1.00 after resolution.
                  </Trans>
                </TooltipContent>
              </Tooltip>
            </span>
          }
          value={formatTicketPreviewUsd(draft.estimate.payoutIfWin)}
          tone="long"
        />
        {draft.estimate.estimated && (
          <p className="text-muted-foreground text-caption m-0 leading-normal">
            <Trans>
              Market orders fill against resting liquidity, so the final price and shares can differ
              from this estimate.
            </Trans>
          </p>
        )}
        {!draft.isLimitValid && draft.orderType === "limit" && (
          <p className="text-destructive text-caption m-0 leading-normal">
            {ticket.tick.kind === "ready" ? (
              <Trans>Limit price must align to the tick size of this market.</Trans>
            ) : ticket.tick.kind === "error" ? (
              <Trans>Couldn&apos;t load this market&apos;s tick size. Please try again.</Trans>
            ) : (
              <Trans>Loading the tick size of this market…</Trans>
            )}
          </p>
        )}
      </div>

      {/* CTA —— 就绪显 Buy（提交真单，票 05），未就绪替成门 CTA（连接钱包 / Enable Trading，票 04）。 */}
      {ticket.primaryAction.kind === "submit" ? (
        <Button
          data-testid="prediction-ticket-submit"
          onClick={onBuy}
          loading={ticket.primaryAction.isPending}
          disabled={ticket.primaryAction.run === null || ticket.primaryAction.isPending}
          className={cn(
            "rounded-container text-title h-12 w-full font-bold",
            TICKET_SOLID_BG_CLASS[activeTone],
          )}
        >
          {/* 🔴 钱不够时**当场说破**，不要让用户签完名再等一个 400 回来告诉他。买入力就在这张
              票据上面那一行，门读的是同一个数（`availableBalance`），二者不会互相打架。 */}
          {draft.submitBlock === "balance" ? (
            <Trans>Not enough balance</Trans>
          ) : (
            <Trans>Buy {active.side.label}</Trans>
          )}
        </Button>
      ) : (
        <PredictionGateCTA action={ticket.primaryAction} onConnect={() => openLoginDialog()} />
      )}
      {/* 🔴 setup 弹窗挂在 CTA 分支**之外**：用户签完最后一步、门重读变 Ready 时，上面的三元会把
          `PredictionGateCTA` 整个卸载——弹窗若挂在里面就会跟着消失，用户看不到那两个绿勾，
          `closeSetup` 也永不执行。弹窗的生死该由它自己的 `isSetupOpen` 决定，不由门态决定。 */}
      <EnableTradingModal setup={ticket.setup} />
      <p className="text-muted-foreground text-caption m-0 text-center leading-normal">
        <Trans comment="Winning outcome tokens require redemption after market resolution; do not imply automatic settlement.">
          Winning outcome tokens are redeemable for $1.00 in pUSD after resolution.
        </Trans>
      </p>
    </section>
  );
}

/**
 * TicketBalanceRow —— active 账户的链上 pUSD 买入力 + 充值入口。
 *
 * **单位显示为 `USD`**（不是 `USDC`，也不是 `pUSD`）。领域名恒为 pUSD——CONTEXT.md §pUSD 的
 * _Avoid_ 第一条就是「叫它 USDC」，ADR-0065 正因拿 USDC 去量 pUSD 账户而误判成 0。这里取
 * 口语渲染 `USD`（pUSD 由合约 1:1 backed，不构成币种误认）：票据要回答的是「这单能花多少」，
 * 不该在下单前上一堂抵押品课。资产面（My Predictions 的 Cash 卡）仍标 `pUSD`，那里的职责
 * 正是回答「为什么我的余额不叫 USDC」。展示用语约定见 CONTEXT.md §pUSD。
 *
 * 各态怎么渲的判据全在纯函数 `ticketBalanceView`（含「读失败绝不退化成 $0.00」），此处只渲染。
 *
 * **余额由票据顶层读、经 props 下发**（不在本组件自取）：同一个数还要喂提交门与拒单消歧，
 * 读一次发下来，杜绝「按钮说钱不够、这一行却显示够」这种同屏打架。
 */
interface TicketBalanceRowProps {
  readonly balance: PredictionOrderTicketBalance;
}

function TicketBalanceRow({ balance }: TicketBalanceRowProps): ReactElement | null {
  const { t } = useLingui();

  const view = ticketBalanceView({
    hasAccount: balance.kind !== "absent",
    balance: balance.kind === "ready" ? balance.value : undefined,
    isLoading: balance.kind === "loading",
    isError: balance.kind === "error",
  });
  if (view.kind === "hidden") return null;

  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground text-label font-semibold">
        <Trans context="prediction-pusd-balance">Balance</Trans>
      </span>
      <span className="flex items-center gap-1.5">
        {view.kind === "loading" ? (
          <Skeleton className="h-[13px] w-20" />
        ) : (
          <span className="text-foreground text-body font-mono font-bold tabular-nums">
            {view.kind === "value" ? view.text : "—"} {/* 币种代码不进翻译目录 */}
            <span className="text-muted-foreground font-semibold">{"USD"}</span>
          </span>
        )}
        {/* 🔴 就地开窗、**不跳整页**（ADR-0081）：整页导航会把用户填了一半的下单票据清空。 */}
        <PredictionDepositDialog
          trigger={
            <Button type="button" variant="secondary" size="small" iconOnly aria-label={t`Deposit`}>
              <Plus />
            </Button>
          }
        />
      </span>
    </div>
  );
}

/** 订单类型菜单——两个**真**选项，故 chevron 名副其实（对比 Expiration：无选项 → 不给 chevron）。 */
function OrderTypeMenu({
  value,
  onChange,
}: {
  readonly value: PredictionOrderType;
  readonly onChange: (next: PredictionOrderType) => void;
}): ReactElement {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="small"
          rightIcon={<ChevronDown />}
          className="text-muted-foreground text-label h-auto p-0 font-bold hover:bg-transparent"
        >
          {value === "limit" ? (
            <Trans context="order-type">Limit</Trans>
          ) : (
            <Trans context="order-type">Market</Trans>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onChange("limit")}>
          <Trans context="order-type">Limit</Trans>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onChange("market")}>
          <Trans context="order-type">Market</Trans>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SummaryRow({
  label,
  value,
  tone,
}: {
  readonly label: ReactElement;
  readonly value: string;
  readonly tone?: "long";
}): ReactElement {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground text-body font-semibold">{label}</span>
      <span
        className={cn(
          "text-title font-mono font-bold tabular-nums",
          tone === "long" ? "text-long" : "text-foreground",
        )}
      >
        {value}
      </span>
    </div>
  );
}
