// 永续挂单 Edit Order sheet 容器（SIGLA-514 → 同屏改价改量）—— 数据装配 + 计划 + 写动作接线，
// body 是纯视觉的 OrderModifySheet。Price / Size 两格同屏编辑，两格同改也只发**一次** modify。
//
// 目标单按 **oid** 定位后从**权威挂单投影**现读（同 OrdersCancelAllSheet 的做法），不吃打开那一瞬的
// 快照：面挂着的时候订单被成交 / 被别处撤掉 / 被改成新 oid，这里都即时反映。HL `modify` 是
// 「撤旧单 + 挂新单」，成功后原 oid 必然从权威投影里消失——于是「见过又没了」既是自动收敛的关闭
// 条件，也是 transport 结果不确定时的最终裁决（本地草稿从不是权威订单状态）。
// @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order
//
// 校验与 body 组装一律走内核联合计划器 `prepareOpenOrderModify`：tick / lot 规整、非正数与 sub-lot 归零
// 拦截、no-op 判定、Order Value、触发单 `t` 与 cloid 透传全在它那儿，壳既不复制价格 / 数量公式，也不碰 repository。
// 面内渲染哪几格由 `canModifyOrderField` 判（与计划器同一矩阵），不可改的格不交给计划器。
// 提交只经 `useModifyOrderActions()` 这一个成品写动作（ADR-0108：门 × in-flight × mutation 都在里面）；
// 结果按内核发布的 `ModifyOrderOutcome` 三态分派（accepted / rejected / unknown，SIGLA-514），
// 壳既拿不到 transport 异常，也就不可能自己去猜「这次到底改进去没有」。
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { WriteRunAbortReason } from "@sigla/account";
import {
  useModifyOrderActions,
  type ModifyOrderOutcome,
  type OpenOrderModifyField,
  type OpenOrderModifyPlan,
  type Order,
  type PerpMarket,
} from "@sigla/perps";
import { prepareOpenOrderModify } from "@sigla/perps/shell";
import { formatOfficialQuote } from "@sigla/shared-kernel";
import { formatReject } from "@sigla/trading-kernel/headless";

import { useAuthedAddress } from "../../../../platform/auth/AuthGate";
import { notify } from "../../../../platform/feedback/feedback";
import { hapticError, hapticImpact } from "../../../../platform/haptics/haptics";
import { LoadingPanel, SheetHeader } from "../../../../ui";
import { useOrderTypeLabels } from "../../orderTypeLabels";
import { useOpenOrdersProjection } from "../../useOpenOrdersProjection";
import { useWriteBlockNotice } from "../../useWriteBlockNotice";
import { orderPriceText, orderValueText } from "../orderCardTexts";
import { canModifyOrderField } from "./orderModifyFields";
import {
  OrderModifySheet,
  type OrderModifySummaryRow,
  type OrderModifySummaryValue,
} from "./OrderModifySheet";

type BlockedReason = Extract<OpenOrderModifyPlan, { status: "blocked" }>["reason"];

const FIELDS: ReadonlyArray<OpenOrderModifyField> = ["price", "size"];

/** 编辑框初值（无千分位，能直接回喂计划器）。 */
function initialDraft(order: Order, market: PerpMarket, field: OpenOrderModifyField): string {
  return field === "price"
    ? // 初值会被原样提交回去（`prepareOpenOrderModify` 的 `roundToValidTick(order.limitPrice, order.side)`）
      // ⇒ 走同一个「协议量化」门、同取原单方向。
      market.roundToValidTick(order.limitPrice, order.side)
    : // 回填走不抛错的 `formatSizeForInput`：`formatSize` 对截断到 0 的量抛 RangeError，
      // 而本容器每帧都按 oid 现读权威行 —— 真撞上就是渲染期崩屏，不是一句错误提示。
      market.formatSizeForInput(order.size);
}

/** 摘要两侧共用同一支 size formatter：原值与新值不能一个带千分位、一个不带。 */
function sizeText(market: PerpMarket, order: Order, value?: string): string {
  return `${market.formatSizeFormatted(value ?? order.size)} ${order.coin}`;
}

export function PerpOrderModifySheet({
  oid,
  onClose,
}: {
  oid: number;
  /** 请持有者关闭 sheet（改单已受理 / 结果未知 / 目标单已从权威挂单消失），须是稳定引用。 */
  onClose: () => void;
}) {
  const addr = useAuthedAddress();
  const rows = useOpenOrdersProjection(addr).projection.visibleRows;
  const target = rows.find((row) => row.type === "perps" && row.order.oid === oid);
  const found = target !== undefined;

  // 目标单从权威投影里消失（成交 / 别处撤掉 / 本次改单已落地换了新 oid）→ 收面。
  //
  // 判据是「**见过之后**又没了」，不是「此刻没有」：刚点开时挂单可能还在飞，后者在那一帧同样成立，
  // 于是刚点开的面会自己消失（OrdersCancelAllSheet 踩过同一个坑）。
  const hasSeenTarget = useRef(false);
  useEffect(() => {
    if (found) {
      hasSeenTarget.current = true;
      return;
    }
    if (hasSeenTarget.current) onClose();
  }, [found, onClose]);

  if (target === undefined || target.type !== "perps") {
    // 定高与就绪态相当，读到数据时 sheet 高度不跳
    return (
      <View className="min-h-[180px] justify-center">
        <LoadingPanel />
      </View>
    );
  }
  return <PerpOrderModifyContent order={target.order} market={target.market} onClose={onClose} />;
}

function PerpOrderModifyContent({
  order,
  market,
  onClose,
}: {
  order: Order;
  market: PerpMarket;
  onClose: () => void;
}) {
  const { i18n, t } = useLingui();
  const blockNotice = useWriteBlockNotice();
  const marketLabel = useOrderTypeLabels().market;
  const actionFor = useModifyOrderActions();
  // 面内只放可改的格；不可改的格不交给计划器（它沿用原值）。
  const fields = FIELDS.filter((field) => canModifyOrderField(order, field));
  const [drafts, setDrafts] = useState<Partial<Record<OpenOrderModifyField, string>>>(() =>
    Object.fromEntries(fields.map((field) => [field, initialDraft(order, market, field)])),
  );
  const [error, setError] = useState<string | null>(null);
  const isSubmitting = actionFor.pendingOid === order.oid;
  // 上一次改单结果未确认（unknown 还没被权威挂单收敛）⇒ 同 in-flight 一样锁住确认键：
  // 那笔可能已经生效，再发一次就是把同一改动打第二遍。
  const isAwaitingConfirmation = actionFor.isAwaitingConfirmation(order.oid);

  // 计划器是纯函数 ⇒ 渲染期直接算，不进 state（派生别落 state）。摘要上的新值取的正是
  // 「将要提交的那份 body」，草稿非法或规整后与原值等价时不出新值（那两种都不会发 modify）。
  const plan = prepareOpenOrderModify({ order, market, edits: drafts });
  const ready = plan.status === "ready" ? plan : undefined;

  // 原值与挂单卡同一文案单点（`orderCardTexts`）；新值只在该格真的会变时给。
  const notional = ready?.notional ?? null;
  const summary: Record<OrderModifySummaryRow, OrderModifySummaryValue> = {
    price: {
      current: orderPriceText(order, market, marketLabel),
      // `plan.order.p` 已是将要发出去的那份 body 价（计划器按 `order.side` 量化过）⇒ 镜像门在
      // 合法 tick 上逐位恒等，只补千分位。`$` 前缀与原值（`orderCardTexts`）同口径。
      next: ready?.priceChanged
        ? `$${market.formatOfficialPriceFormatted(ready.order.p)}`
        : undefined,
    },
    size: {
      current: order.closesEntirePosition ? t`Close Position` : sizeText(market, order),
      next: ready?.sizeChanged ? sizeText(market, order, ready.order.s) : undefined,
    },
    value: {
      current: orderValueText(order, marketLabel),
      // 计划器对不可计算的单（整仓 TP/SL / 触发市价单）回 null；价量互抵、价值没变时不画箭头。
      next:
        notional === null ||
        (order.orderValue !== undefined && notional.isEqualTo(order.orderValue))
          ? undefined
          : `$${formatOfficialQuote(notional)}`,
    },
  };

  // 非法草稿只置灰确认键（草稿本身就是可见反馈）；类型 / TIF 不支持则改什么都发不出去，须说明原因。
  const blockedNotice = (reason: BlockedReason): string | null => {
    switch (reason) {
      case "invalidInput":
        return null;
      case "unsupportedTif":
        return t`Modifying this TIF order is not supported`;
      case "unsupportedOrderType":
        return t`Modifying this order type is not supported`;
    }
  };

  // 门文案与下单 / 撤单同一张穷尽表（ADR-0204 决策 4）；无声档由 action 自己开登录 / 说明窗，这里不重复提示。
  const gateMessage = (reason: WriteRunAbortReason<unknown> | undefined): string | null =>
    blockNotice(reason)?.message ?? null;

  const onConfirm = () => {
    // 本 oid 已有改单在飞 ⇒ 这一下彻底不算数（按钮已置灰，这里挡的是「灰之前落下的第二下」）。
    // 不能让它往下走：`createTradingWriteAction.run()` 对 in-flight 回的是**不带 reason** 的
    // `{ ran: false }`，走完一圈只会把面上已有的说明洗掉，既没反馈也没提交。
    if (isSubmitting || isAwaitingConfirmation) return;
    // noop / blocked 时确认键已置灰；这里只兜「置灰之前落下的那一下」。
    if (plan.status !== "ready") return;
    setError(null);
    void actionFor({ market, oid: plan.oid, order: plan.order })
      .run()
      .then((outcome) => {
        if (!outcome.ran) {
          // `{ ran: false }` 且无 reason = 这一发根本没出去（动作已 in-flight，双击的第二下）。
          // 那种情况下**保留**现有行内说明——把它洗成 null 会让面上既没反馈、按钮又是可点的。
          // 差授权一类的门自己开了说明窗，同样不覆盖既有文案。
          const gate = gateMessage(outcome.reason);
          if (gate !== null) setError(gate);
          return;
        }
        applyOutcome(outcome.result);
      });
  };

  /**
   * 内核发布的改单终态三分（SIGLA-514）。三条的分野是**重试策略**，不是措辞：
   * - accepted：HL 已受理 ⇒ 提示 + 收面，改后单由权威挂单以新 oid 回读。
   * - rejected：确定没生效 ⇒ 原样透出 HL 可操作原因，**保留草稿**让用户改正。
   * - unknown：可能已生效 ⇒ 只说「没能确认」并指向权威表，不宣称失败、不催重试；
   *   收面（本地草稿不是权威状态），同一 oid 的重发由 action 的 `isAwaitingConfirmation` 挡着，
   *   权威挂单里原 oid 一消失本面也会自行收敛。
   */
  const applyOutcome = (result: ModifyOrderOutcome): void => {
    if (result.kind === "rejected") {
      setError(formatReject(result.message, i18n));
      // 被拒 = 结果落地（面内 inline error 是可见反馈），与 unknown / accepted 同线。
      hapticError();
      return;
    }
    notify(
      result.kind === "accepted"
        ? t`Order modified`
        : t`We couldn't confirm this modification. Check Open orders or Order history.`,
      result.kind === "accepted" ? "info" : "error",
    );
    // accepted = HL 已受理但未终结 ⇒ 轻冲击；unknown = 结果不明 ⇒ 归失败档。
    if (result.kind === "accepted") {
      hapticImpact();
    } else {
      hapticError();
    }
    onClose();
  };

  return (
    <>
      <SheetHeader title={t`Edit Order`} />
      <View className="px-5">
        <OrderModifySheet
          order={order}
          marketName={market.displayName}
          inputs={fields.map((field) => ({
            field,
            draft: drafts[field] ?? "",
            onChange: (text: string) => {
              // 逗号**归一**成小数点，不是删掉：`inputMode="decimal"` 出的是设备 locale 的数字键盘，
              // de-DE / fr-FR / es-LA / it-IT / pt-PT / id-ID 这些已发布 locale 的分隔键发的是 `,`。
              // 直接 strip 会把 `1,5` 变成 `15`（十倍价），而且它还是一份完全合法的 `ready` 计划。
              const next = text.replace(/,/g, ".").replace(/[^0-9.]/g, "");
              // 键入期接纳门（SIGLA-1151）：先归一再判，非法形态草稿不变；提交门 / 红框不动。
              const accepted =
                field === "price" ? market.acceptsPriceInput(next) : market.acceptsSizeInput(next);
              if (!accepted) return;
              setDrafts((prev) => ({ ...prev, [field]: next }));
              setError(null);
            },
          }))}
          summary={summary}
          error={error ?? (plan.status === "blocked" ? blockedNotice(plan.reason) : null)}
          confirm={{
            disabled: plan.status !== "ready" || isSubmitting || isAwaitingConfirmation,
            submitting: isSubmitting || isAwaitingConfirmation,
            onPress: onConfirm,
          }}
        />
      </View>
    </>
  );
}
