// 杠杆 sheet body —— 跨面共享件（下单表单 + 持仓行）。两处都放进各自持有的原生 sheet（ADR-0233：下单表单
// SIGLA-1911，持仓面板 `PositionActionSheet` SIGLA-1913）。关闭策略归持有者：受理后调 `onClose`（传 `sheet.confirm`）。
// 与 margin mode 共用 HL updateLeverage（同写 isCross+leverage，marginMode 取 resolved 维度）。写与 pending 留在 body 内。
//
// 目标市场由触发点**显式传入**（SIGLA-510）：`coin` 是持仓行 / 下单面各自的 canonical 目标 key，
// 不再从 active market store 隐式推导。持仓面要从非当前市场的仓位直接改杠杆，而打开编辑器既不切
// active market 也不动下单区；sheet 挂载期间 active market 再变也改不动它绑定的 coin。
//
// 回执由内核分类（ADR-0311，承 SIGLA-498），本层经 `useWriteReceiptPresenter`（sheet 面）呈现，不理解 signer
// 或 HL transport：
// - accepted：HL 已受理 —— onClose()，toast 在 sheet 退场后露面；与之后账户快照刷新成不成功无关。
// - rejected / notSent：确定没生效，结果行留在 sheet 内，可改可重提。
// - unknown：请求发出但没拿到确定 ack —— 结果行给核实提示，成品 action 的 `awaitingConfirmation` 挡住 CTA，
//   直到 `(user, coin)` 权威投影收敛；期间**不诱导盲重试**。
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useAllPerpMarkets,
  usePerpMarket,
  useResolvedTradingMode,
  useUpdateLeverageAction,
  type PerpMarket,
  type ResolvedTradingMode,
} from "@sigla/perps";
import { formatTradingModeFeedback } from "@sigla/perps/shell";
import type { Address } from "@sigla/shared-kernel";

import { useAuthedAddress } from "../../platform/auth/AuthGate";
import { SheetHeader } from "../../ui";
import { LeverageSheetSkeleton } from "./leverage/LeverageSheetSkeleton";
import { LeverageSheetView } from "./leverage/LeverageSheetView";
import { useWriteReceiptPresenter } from "./useWriteReceiptPresenter";
import { WriteResultRow } from "./WriteResultRow";

export function LeverageSheet({
  coin,
  onClose,
}: {
  coin: string;
  /** 写入已被 HL 受理：请持有者关闭 sheet。 */
  onClose: () => void;
}) {
  // 目标市场解析走全 multiverse（含 HIP-3）：目标 coin 由触发点钉死，这里只按它取 PerpMarket。
  // 市场读状态（SIGLA-499）：市场没解析时必须分清「还在解析」与「解析完了也没有这个市场」。
  // 前者 = universe 还在取 meta；后者 = 取数落地/失败但拿不到该 coin 的市场。
  // 两者都不得落进有市场的分支——tier 金额只能从真实 PerpMarket 出，缺市场时一个数字都不显示。
  const market = usePerpMarket(coin);
  const { isLoading } = useAllPerpMarkets();
  const addr = useAuthedAddress();

  if (market === undefined) {
    if (isLoading) {
      return (
        <LeverageSheetShell>
          <LeverageSheetSkeleton />
        </LeverageSheetShell>
      );
    }
    return (
      <LeverageSheetShell>
        <LeverageSheetSkeleton
          showPlaceholders={false}
          overlay={
            <Text className="text-center text-body font-semibold text-muted-foreground">
              <Trans>Market data is unavailable, so leverage can&apos;t be adjusted.</Trans>
            </Text>
          }
        />
      </LeverageSheetShell>
    );
  }
  // key 把「market + 账户」钉成同一快照：换目标 coin / 切账户会重挂容器，本地 pending 杠杆与随之
  // 派生的 tier 金额一起重置，杜绝新币配旧杠杆、或新杠杆配旧 tier 金额的交叉组合。
  return (
    <LeverageTarget
      key={`${market.coin}:${addr ?? "anonymous"}`}
      market={market}
      addr={addr}
      onClose={onClose}
    />
  );
}

/**
 * 三态（加载 / 市场不可用 / 就绪）共用的外壳：标题 + 左右留白恒在，body 只换中间那块。
 *
 * 标题必须恒在：原生 sheet 的 `auto` 档高度跟内容走，标题若等数据到了才挂，弹窗会在开场动画途中
 * 变高（肉眼的「弹出后又顿一下」）。同理未就绪态的 body 由 `LeverageSheetSkeleton`
 * 占满就绪态的高度，不再是一个把弹窗压成一条的裸 spinner。
 */
function LeverageSheetShell({ children }: { children: ReactNode }) {
  return (
    <>
      <SheetHeader title={<Trans>Adjust Leverage</Trans>} />
      <View className="px-5">{children}</View>
    </>
  );
}

/**
 * 权威帧就绪闸。`activeAssetData.leverage` 是该 `(user, coin)` 的唯一权威（ADR 见
 * `tradingModePolicy`），没到之前 `resolveTradingMode` 只发持仓 / 缓存的**只读占位**。
 *
 * 必须挡住，因为占位期是双向有害的（SIGLA-510 新增的非活动市场入口才够得着——活动市场那条
 * 路上下单面早就替我们把 `(addr, coin)` 的订阅捂热了）：
 * - 往外写：`useUpdateLeverage.submit()` 在权威缺席时直接吐 `notSent`，壳会把它印成
 *   「没发出，请重试」——用户什么都没做错，那是空转的一次提交。
 * - 往里读：pending 初值取自占位，等权威到了 `currentLeverage` 变而 pending 不变，CTA 会
 *   自己从「值没变」跳成可提交，预置一个用户从没选过的杠杆。
 * 就绪后才挂编辑器：`useState` 因此必然种在权威值上，两个失败模式同时消失。
 */
function LeverageTarget({
  market,
  addr,
  onClose,
}: {
  market: PerpMarket;
  addr: Address | undefined;
  onClose: () => void;
}) {
  // activeAssetData 权威态按 (addr, coin) 订阅，故读写 hook 都须传真实 addr。
  const resolved = useResolvedTradingMode(market, addr);
  if (!resolved.isAuthoritative) {
    return (
      <LeverageSheetShell>
        <LeverageSheetSkeleton />
      </LeverageSheetShell>
    );
  }
  return <LeverageContent market={market} addr={addr} resolved={resolved} onClose={onClose} />;
}

function LeverageContent({
  market,
  addr,
  resolved,
  onClose,
}: {
  market: PerpMarket;
  addr: Address | undefined;
  /** 已就绪的权威 `(user, coin)` 交易模式；占位态永远到不了这里。 */
  resolved: ResolvedTradingMode;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(resolved.leverage);
  // 副标题「current leverage」基准：真正冻在挂载帧，不像 `resolved.leverage` 那样随权威投影收敛
  // 继续变化——`unknown` 终态期间 sheet 不关、还在等 `(user, coin)` 收敛，此刻 `resolved.leverage`
  // 若真的更新，裸用它会让副标题在用户眼皮底下悄悄改口径。
  const [baselineLeverage] = useState(resolved.leverage);
  const { i18n } = useLingui();

  // 门 × 值有没有变 × in-flight × 未确认的写全在成品写动作里（ADR-0108）——与 web、与下单同一处判定。
  const leverageAction = useUpdateLeverageAction({
    address: addr,
    market,
    leverage: pending,
    currentLeverage: resolved.leverage,
  });
  const presenter = useWriteReceiptPresenter({ surface: "sheet" });

  const onConfirm = () => {
    presenter.clear();
    void leverageAction.run().then((outcome) => {
      if (!outcome.ran) {
        presenter.presentBlocked(outcome.reason);
        return;
      }
      const receipt = outcome.result;
      if (presenter.present(receipt, formatTradingModeFeedback(receipt, i18n)) === "close") {
        onClose();
      }
    });
  };

  // 未确认的写还没被权威态收敛（可能来自另一个入口 / 上一次打开）：CTA 已被 action 禁用；本次回执的
  // 结果行已说明时不再重复。
  const awaitingConfirmation =
    leverageAction.reason?.kind === "action" &&
    leverageAction.reason.reason === "awaitingConfirmation" &&
    presenter.notice === null;

  return (
    <LeverageSheetShell>
      <WriteResultRow notice={presenter.notice} testIDPrefix="leverage-result" className="mb-1" />
      {awaitingConfirmation && (
        <Text className="mb-1 text-label font-semibold text-warning">
          <Trans>
            We couldn&apos;t confirm this update. Checking Hyperliquid for the latest value.
          </Trans>
        </Text>
      )}
      <LeverageSheetView
        market={market}
        leverage={pending}
        currentLeverage={baselineLeverage}
        maxPositionNotional={market.maxPositionNotionalAtLeverage(pending)}
        disabled={leverageAction.disabled}
        isPending={leverageAction.isPending}
        onChange={setPending}
        onConfirm={onConfirm}
      />
    </LeverageSheetShell>
  );
}
