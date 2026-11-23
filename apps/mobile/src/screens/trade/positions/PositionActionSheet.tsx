// 持仓面板动作 sheet（ADR-0233，SIGLA-1913）—— `PositionsOrdersPanel` 自持的唯一一只原生 sheet，主体按动作分派。
//
// 主体在点击那一刻冻结（目标 coin / 点击瞬间的 mark / 分享卡快照 / 批量范围），body 自己按 coin 从权威持仓现读：
// 仓位在 sheet 开着时被平掉 / 转全仓，持有者经 `usePositionSheetTargetGuard` 收起（按取消结算），过期仓位不会被
// 继续提交，body 那一瞬只渲染占位；账户地址一变同样收起。
// 一只 sheet 而不是每个动作一只：在场时再点别的入口被 `declined`（不换掉正在看的内容），关闭中再点排队，
// 原生关闭完成后接续呈现。
//
// body 请关闭走 `controller.confirm`（提交已落地）；目标没了走守卫的 `cancel`；划走 / 遮罩 / 返回键是取消——写动作只在 body 内的确认键上
// 发生，关闭 sheet 永远不会被解释为同意交易。
import { Sheet, type SubjectSheet } from "../../../ui";
import { LeverageSheet } from "../LeverageSheet";
import { OrdersCancelAllSheet } from "../OrdersCancelAllSheet";
import { PositionCloseAllSheet } from "./close/PositionCloseAllSheet";
import { PositionCloseSheet } from "./close/PositionCloseSheet";
import { PositionMarginAdjustSheet } from "./margin/PositionMarginAdjustSheet";
import type { PositionSheetSubject } from "./positionSheetTarget";
import { PositionReverseSheet } from "./reverse/PositionReverseSheet";
import { PositionShareSheet } from "./share/PositionShareSheet";
import { PositionTpslSheet } from "./tpsl/PositionTpslSheet";

export function PositionActionSheet({
  sheet,
}: {
  readonly sheet: SubjectSheet<PositionSheetSubject, void>;
}) {
  return (
    <Sheet controller={sheet.controller} testID="position-action-sheet">
      {sheet.subject !== null && (
        <PositionActionBody subject={sheet.subject} onClose={sheet.controller.confirm} />
      )}
    </Sheet>
  );
}

function PositionActionBody({
  subject,
  onClose,
}: {
  subject: PositionSheetSubject;
  onClose: () => void;
}) {
  switch (subject.kind) {
    case "close":
      return <PositionCloseSheet coin={subject.coin} onClose={onClose} />;
    case "closeAll":
      return <PositionCloseAllSheet coins={subject.coins} onClose={onClose} />;
    case "reverse":
      return <PositionReverseSheet coin={subject.coin} onClose={onClose} />;
    case "tpsl":
      return <PositionTpslSheet coin={subject.coin} onClose={onClose} />;
    case "margin":
      return (
        <PositionMarginAdjustSheet coin={subject.coin} markPx={subject.markPx} onClose={onClose} />
      );
    case "leverage":
      return <LeverageSheet coin={subject.coin} onClose={onClose} />;
    case "share":
      return <PositionShareSheet snapshot={subject.snapshot} />;
    case "cancelAllOrders":
      return (
        <OrdersCancelAllSheet
          onlyCoin={subject.onlyCoin}
          onlyPerps={subject.onlyPerps}
          onClose={onClose}
        />
      );
  }
}
