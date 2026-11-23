// 下单表单（issue 03 装配 + 04 pills + 05 actions）—— 消费 @sigla/perps 的 order-ticket 单一接口；
// 所有金融派生走 controller 裁决，View 只格式化。订单类型 / TIF / 保证金模式 / 杠杆四张 sheet 由本表单自持
// （ADR-0233 功能自持原生 sheet）：body 在票据子树里，ticket / 账户 / 市场作用域天然可达；数量单位 sheet 归
// `PerpsQuantityInput`，下单确认 sheet 归 `PerpsOrderActions`。
// Account Type 入口只留「偏好设置」一处（trade 面板 pill 已下线），见 apps/mobile/src/screens/settings/account/preferences/。
// 下单按钮消费 perps 的成品写动作 `usePlaceOrderAction`（ADR-0108）：门 / 确认 / in-flight / 真提交
// 全在 `run()` 里，OrderConfirmSheet 退化为纯呈现，写入点仍在 controller.submit() 并重新裁决。
// 该装配住在 `usePerpsPlaceOrderActions`；草稿 selector 两种模式都常驻，dual 最终动作仍各按按钮 side 裁决。
import { View, type LayoutChangeEvent } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { useTradingWriteEntryAction } from "@sigla/account";
import { useOrderTicketSelection, useTradeCapacityPrefetch, type PerpMarket } from "@sigla/perps";

import { useAuthedAddress } from "../../../platform/auth/AuthGate";
import { FieldError, Sheet, SideToggle, useSheet, useSheetWith } from "../../../ui";
import { CheckRow } from "../CheckRow";
import { LeverageSheet } from "../LeverageSheet";
import { OrderFormFocusProvider } from "../OrderFormFocusProvider";
import { useOrderTypeLabels } from "../orderTypeLabels";
import { OrderTypeTrigger } from "../OrderTypeTrigger";
import {
  usePerpsOrderFields,
  usePerpsOrderInputRejection,
  usePerpsOrderTicketContext,
  usePerpsOrderTicketInteractionIdentity,
} from "../PerpsOrderTicketContext";
import { TicketChaseExecutionRow, TicketTifRow } from "../TicketTifRow";
import { TIF_LABEL } from "../tifPresentation";
import { useCancelSheetOnIdentityChange } from "../useCancelSheetOnIdentityChange";
import { AttachedTpslInputs } from "./inputs/AttachedTpslInputs";
import { ChaseOrderInputs } from "./inputs/ChaseOrderInputs";
import { ScaleRangeInput } from "./inputs/ScaleRangeInput";
import { TrailingActivationField, TrailingRetracementInput } from "./inputs/TrailingStopInputs";
import { TriggerPriceInput } from "./inputs/TriggerPriceInput";
import { PerpsOrderAccount } from "./PerpsOrderAccount";
import { PerpsOrderActions } from "./PerpsOrderActions";
import { PerpsOrderDetails } from "./PerpsOrderDetails";
import { perpsOrderInputRejectionText } from "./perpsOrderFeedbackText";
import { PerpsPriceInput } from "./PerpsPriceInput";
import { PerpsQuantityInput } from "./PerpsQuantityInput";
import { LeverageMarginPills } from "./settings/LeverageMarginPills";
import { MarginModeSheet } from "./settings/MarginModeSheet";
import { OrderTifSheet } from "./settings/OrderTifSheet";
import { OrderTypeSheet } from "./settings/OrderTypeSheet";
import { PerpsOrderSummary } from "./summary/PerpsOrderSummary";

export function OrderForm({
  market,
  onLayout,
}: {
  market: PerpMarket;
  /** 上区两列拿本卡片的高度当盘口档数的权威（SIGLA-591）；卡片自身不读它。 */
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const { i18n, t } = useLingui();
  const orderTypeLabels = useOrderTypeLabels();
  const ticket = usePerpsOrderTicketContext();
  const inputRejection = usePerpsOrderInputRejection();
  const orderTypeSheet = useSheet();
  const tifSheet = useSheet();
  // 杠杆 / 保证金模式的目标市场在呈现时快照（SIGLA-510：sheet 在场期间换市场改不动它绑定的目标）。
  const marginModeSheet = useSheetWith<PerpMarket>();
  const leverageSheet = useSheetWith<string>();
  // 票据身份（账户 × 市场）一变，表单内在场的 sheet 全部收起，旧选择不落到新市场。
  const interactionIdentity = usePerpsOrderTicketInteractionIdentity();
  useCancelSheetOnIdentityChange(orderTypeSheet, interactionIdentity);
  useCancelSheetOnIdentityChange(tifSheet, interactionIdentity);
  useCancelSheetOnIdentityChange(marginModeSheet.controller, interactionIdentity);
  useCancelSheetOnIdentityChange(leverageSheet.controller, interactionIdentity);
  const draft = usePerpsOrderFields([
    "tab",
    "side",
    "bbo",
    "chasePrice",
    "capabilities",
    "leverage",
    "marginMode",
    "tif",
    "twapRandomize",
    "reduceOnly",
  ]);
  const { leverage, marginMode } = draft;
  // 与 LeverageSheet / 下单票据同一身份键（`(authed user, coin)`），预取与租约才命中同一份权威帧。
  const address = useAuthedAddress();
  const entryAction = useTradingWriteEntryAction();
  const prefetchTradeCapacity = useTradeCapacityPrefetch();
  const chaseMode = draft.tab === "chase";
  // 追价价格行与距离一格读草稿当前 side 的裁决（距离越界的内联错误出自它的 issues）。
  const chaseVerdict = useOrderTicketSelection(ticket, (view) => view[view.fields.side]);
  const chaseDraft = { side: draft.side, bbo: draft.bbo, chasePrice: draft.chasePrice };
  const isLimit = draft.capabilities.needsLimitPrice;
  const showTrigger = draft.capabilities.needsTriggerPrice;
  const twapMode = draft.capabilities.isTwap;
  const scaleMode = draft.capabilities.isScale;
  const trailingMode = draft.capabilities.isTrailingStop;
  // TIF 下拉只给普通限价 / Scale（SIGLA-812 逐档比对）。稿 L578 对 Stop/Take Limit 也画了下拉，
  // 但 HL 的 trigger 单 wire 只有 `{isMarket, triggerPx, tpsl}`、没有 tif 字段（官方
  // exchange-endpoint「Place an order」），能力缺席即不画——以协议为准偏离稿（ADR-0117）。
  const showOptions = (isLimit && !showTrigger) || scaleMode;
  // 随单 TP/SL 只挂普通 Limit / Market。Trailing Stop 是独立 `trailingStop` action，HL 不接受给它挂 OCO。
  const showAttachedTpsl = draft.tab === "limit" || draft.tab === "market";
  // 「只减仓」恒显，但落点有两处（单独成行 / 作为 TIF 行的左槽），故先做成元素再按档摆放——
  // 写成嵌套组件会让它每次渲染换身份、勾选态跟着重挂。
  const reduceOnlyCheck = (
    <CheckRow
      testID="order-reduce-only"
      on={draft.reduceOnly}
      label={t`Reduce only`}
      onToggle={() => ticket.dispatch({ type: "toggleReduceOnly", enabled: !draft.reduceOnly })}
    />
  );
  // 保证金模式与杠杆读同一个权威帧（`useResolvedTradingMode`），故同样先取后弹。
  const onOpenMarginMode = () => {
    void entryAction.run().then(async (outcome) => {
      if (!outcome.ran) return;
      await prefetchTradeCapacity(address, market.coin);
      await marginModeSheet.present(market);
    });
  };
  // 先把 (user, coin) 权威帧取到手再弹：根部 `TradeCapacityLease` 在前台常驻持有当前交易对的
  // 订阅，这里同步就绪、零延迟；只有冷启首帧未到那一瞬才会等，最多一档超时仍照弹（面自带未就绪态）。
  const onOpenLeverage = () => {
    void entryAction.run().then(async (outcome) => {
      if (!outcome.ran) return;
      await prefetchTradeCapacity(address, market.coin);
      await leverageSheet.present(market.coin);
    });
  };
  return (
    <OrderFormFocusProvider>
      <View className="flex-1 gap-2.5" onLayout={onLayout}>
        <LeverageMarginPills
          marginMode={marginMode}
          leverage={leverage}
          onOpenMarginMode={onOpenMarginMode}
          onOpenLeverage={onOpenLeverage}
        />

        {/* 方向是第一个决策，落在订单类型之上（稿 L1085 → L1117：订单类型挨着它管的那组字段）。
          只 dispatch chooseSide，不开确认、不签名、不提交；dual 的两颗最终按钮仍各跑自己的
          side action。
          🔴 **两种入口模式都渲染**，稿的 `tset.entry === "single"` 门**不照抄**（SIGLA-813）：
          dual 路径是 `placeOrder[side].run()`，从不 dispatch chooseSide ⇒ 没有这个切换器，
          `draft.side` 就恒停在默认值，而 `Best` 键、失焦量化 `roundToValidTick(v, side)`、
          触发价方向校验、TP/SL 换算方向全按它走——量化那条会让框里显示的价与签上链的价分叉
          （ADR-0134 决策 1）。同一条判据 ADR-0117 已为现货写过一次。 */}
        <SideToggle
          testID="order-side-selector"
          side={draft.side}
          onChange={(side) => ticket.dispatch({ type: "chooseSide", side })}
          buyTestID="order-side-buy"
          sellTestID="order-side-sell"
          buyLabel={<Trans>Long</Trans>}
          sellLabel={<Trans>Short</Trans>}
        />
        {/* 下方展示只从 draft.side 派生，不维护 Mobile 平行状态。 */}

        {/* 订单类型（呈现件与现货同一份，SIGLA-594） */}
        <OrderTypeTrigger
          testID="order-type-trigger"
          label={orderTypeLabels[draft.tab]}
          onPress={() => void orderTypeSheet.present()}
        />

        {/* 条件单触发价（标记价基准）—— 4 个 trigger tab 专属 */}
        {showTrigger && <TriggerPriceInput market={market} />}

        {/* Chase 没有价格输入，追价价与最大距离**占的就是价格槽**（稿 L1258：在限价框的位置）。
          生命周期风险披露只出在二次确认弹窗（ConfirmSheet），表单不再摊一块橙色提示。 */}
        {chaseMode ? (
          <ChaseOrderInputs market={market} draft={chaseDraft} verdict={chaseVerdict} />
        ) : scaleMode ? (
          // Scale 也没有单一限价框，价格槽装的是区间两格 + 子单数/偏差两格（稿 L1187 → L1213，
          // 全部排在 Qty 之上）——总量与滑杆复用下面的数量块。
          <ScaleRangeInput market={market} />
        ) : trailingMode ? (
          // Trailing Stop 同样没有限价框：回撤占价格槽（官方字段顺序 Retracement 在 Size 之上）。
          <TrailingRetracementInput />
        ) : (
          <PerpsPriceInput market={market} />
        )}
        <PerpsQuantityInput market={market} />
        <PerpsOrderAccount coin={market.coin} />

        {twapMode && <PerpsOrderDetails market={market} />}

        {/* TWAP 子单大小随机化 */}
        {twapMode && (
          <CheckRow
            testID="order-twap-randomize"
            on={draft.twapRandomize}
            // 随机化的是**子单大小**（官方：±20% of the original trade size），不是子单时间。
            label={t`Randomize sub-order size`}
            onToggle={() =>
              ticket.dispatch({
                type: "editTwapSchedule",
                patch: { twapRandomize: !draft.twapRandomize },
              })
            }
          />
        )}

        {/* 选项行（SIGLA-774，稿把两者画在同一行）：左「只减仓」恒显，右 TIF 只在普通限价 / Scale
          出现——两者共用单一 TIF 事实源。TIF 缺席时这一行退回原来的只减仓单控件，不留空壳。 */}
        {showOptions ? (
          <TicketTifRow
            testID="order-time-in-force"
            label={TIF_LABEL[draft.tif]}
            onPress={() => void tifSheet.present()}
            lead={reduceOnlyCheck}
          />
        ) : chaseMode ? (
          <TicketChaseExecutionRow testID="order-chase-execution" lead={reduceOnlyCheck} />
        ) : trailingMode ? (
          // 激活价勾选与输入落在选项行区（只减仓之下）。取消勾选由内核清掉激活价。
          <View className="gap-2">
            {reduceOnlyCheck}
            <TrailingActivationField market={market} />
          </View>
        ) : (
          reduceOnlyCheck
        )}

        {/* 随单 TP/SL（SIGLA-497）：仅普通 Limit / Market 父单——独立条件单 / Scale / TWAP /
          Trailing Stop 是另外几条语义路径，HL 不支持给它们挂 attached OCO。与上面的「只减仓」两个入口恒可见，
          勾一个自动关另一个（order-ticket 的 exclusiveInvariants，壳不重复实现）。
          落在只减仓之后是稿的块序（L1519 → L1608）：短的固定行在上，勾开后高度大变的
          TP/SL 两腿在下，不把下面的摘要整体顶走。 */}
        {showAttachedTpsl && <AttachedTpslInputs market={market} />}

        {inputRejection !== null && (
          <FieldError testID="order-input-feedback" size="sm" centered>
            {perpsOrderInputRejectionText(inputRejection, i18n)}
          </FieldError>
        )}

        {/* 摘要 → Max/Margin → 提交，按稿 rev `920483907` L1204 的底部块顺序（SIGLA-594）。
          TWAP 档整块不印（稿 `summary()` 对 TWAP 直接返回 null）：母单按 30s 量级切片分批成交，
          提交时不存在可确认的单次保证金占用与强平价，印出来是把估算冒充协议值。 */}
        {!twapMode && <PerpsOrderSummary market={market} />}
        <PerpsOrderActions market={market} onOpenLeverage={onOpenLeverage} />

        {/* 本表单自持的选择 / 设置 sheet：选中生效后各自经 `confirm` 关闭，取消（下拉 / 遮罩 / ✕）不改值。 */}
        <Sheet controller={orderTypeSheet} testID="order-type-native-sheet">
          <OrderTypeSheet ticket={ticket} onDone={orderTypeSheet.confirm} />
        </Sheet>
        <Sheet controller={tifSheet} testID="order-time-in-force-native-sheet">
          <OrderTifSheet ticket={ticket} onDone={tifSheet.confirm} />
        </Sheet>
        <Sheet controller={marginModeSheet.controller} testID="margin-mode-native-sheet">
          {marginModeSheet.subject !== null && (
            <MarginModeSheet
              market={marginModeSheet.subject}
              onClose={marginModeSheet.controller.confirm}
            />
          )}
        </Sheet>
        <Sheet controller={leverageSheet.controller} testID="leverage-native-sheet">
          {leverageSheet.subject !== null && (
            <LeverageSheet
              coin={leverageSheet.subject}
              onClose={leverageSheet.controller.confirm}
            />
          )}
        </Sheet>
      </View>
    </OrderFormFocusProvider>
  );
}
