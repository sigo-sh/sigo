import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import type {
  VaultDetail,
  VaultHistoryPoint,
  VaultPersonalPerformance,
  VaultPortfolioSnapshot,
} from "../domain/Vault";
import type { VaultLedgerEvent } from "../domain/VaultLedgerEvent";

function isVaultEvent(event: VaultLedgerEvent, vaultAddress: string): boolean {
  return event.vaultAddress.toLowerCase() === vaultAddress.toLowerCase();
}

function vaultCashFlow(event: VaultLedgerEvent): BigNumber {
  if (event.kind === "deposit") return safeBN(event.amountUsd);
  return safeBN(event.netWithdrawnUsd).negated();
}

function followerEquityFlow(event: VaultLedgerEvent): BigNumber {
  if (event.kind === "deposit") return safeBN(event.amountUsd);
  return safeBN(event.requestedUsd).negated();
}

function followerCashFlow(event: VaultLedgerEvent): BigNumber {
  if (event.kind === "deposit") return safeBN(event.amountUsd);
  return safeBN(event.netWithdrawnUsd).negated();
}

function intervalEvents(
  events: readonly VaultLedgerEvent[],
  startTime: number,
  endTime: number,
): readonly VaultLedgerEvent[] {
  return events.filter((event) => event.time > startTime && event.time <= endTime);
}

function eventWeight(startTime: number, endTime: number, eventTime: number): BigNumber {
  const duration = endTime - startTime;
  if (duration <= 0) return safeBN(0);
  return safeBN(String(endTime - eventTime)).div(String(duration));
}

function intervalReturn(
  portfolio: VaultPortfolioSnapshot,
  pointIndex: number,
  vaultEvents: readonly VaultLedgerEvent[],
): BigNumber | null {
  const previousValue = portfolio.accountValueHistory[pointIndex - 1];
  const currentValue = portfolio.accountValueHistory[pointIndex];
  const previousPnl = portfolio.pnlHistory[pointIndex - 1];
  const currentPnl = portfolio.pnlHistory[pointIndex];
  if (!previousValue || !currentValue || !previousPnl || !currentPnl) return null;
  if (
    previousValue.timestamp !== previousPnl.timestamp ||
    currentValue.timestamp !== currentPnl.timestamp
  ) {
    return null;
  }

  const weightedVaultFlows = intervalEvents(
    vaultEvents,
    previousValue.timestamp,
    currentValue.timestamp,
  ).reduce(
    (sum, event) =>
      sum.plus(
        vaultCashFlow(event).times(
          eventWeight(previousValue.timestamp, currentValue.timestamp, event.time),
        ),
      ),
    safeBN(0),
  );
  const capital = safeBN(previousValue.value).plus(weightedVaultFlows);
  if (capital.isZero()) return safeBN(0);

  return safeBN(currentPnl.value).minus(previousPnl.value).div(capital);
}

function deriveAccountValueHistory(
  detail: VaultDetail,
  portfolio: VaultPortfolioSnapshot,
  followerEvents: readonly VaultLedgerEvent[],
  vaultEvents: readonly VaultLedgerEvent[],
): readonly VaultHistoryPoint[] | null {
  const followerState = detail.followerState;
  if (!followerState || portfolio.accountValueHistory.length < 2) return null;

  const equities: BigNumber[] = Array.from({ length: portfolio.accountValueHistory.length }, () =>
    safeBN(0),
  );
  equities[equities.length - 1] = safeBN(followerState.vaultEquityUsd);

  for (let pointIndex = equities.length - 1; pointIndex >= 1; pointIndex -= 1) {
    const currentEquity = equities[pointIndex];
    const previousPoint = portfolio.accountValueHistory[pointIndex - 1];
    const currentPoint = portfolio.accountValueHistory[pointIndex];
    if (!currentEquity || !previousPoint || !currentPoint) return null;

    const rate = intervalReturn(portfolio, pointIndex, vaultEvents);
    if (!rate) return null;
    const userEvents = intervalEvents(
      followerEvents,
      previousPoint.timestamp,
      currentPoint.timestamp,
    );
    const equityFlow = userEvents.reduce(
      (sum, event) => sum.plus(followerEquityFlow(event)),
      safeBN(0),
    );
    const weightedEquityFlow = userEvents.reduce(
      (sum, event) =>
        sum.plus(
          followerEquityFlow(event).times(
            eventWeight(previousPoint.timestamp, currentPoint.timestamp, event.time),
          ),
        ),
      safeBN(0),
    );
    const growthFactor = safeBN(1).plus(rate);
    if (growthFactor.isZero()) return null;

    equities[pointIndex - 1] = currentEquity
      .minus(equityFlow)
      .minus(rate.times(weightedEquityFlow))
      .div(growthFactor);
  }

  const history = portfolio.accountValueHistory.flatMap((point, index) => {
    const equity = equities[index];
    if (!equity || point.timestamp < followerState.vaultEntryTime) return [];
    return [{ timestamp: point.timestamp, value: equity.toFixed() }];
  });
  const firstDeposit = followerEvents.find(
    (event) => event.kind === "deposit" && event.time === followerState.vaultEntryTime,
  );
  const firstHistoryPoint = history[0];
  if (
    firstDeposit?.kind === "deposit" &&
    (!firstHistoryPoint || firstDeposit.time < firstHistoryPoint.timestamp)
  ) {
    return [
      { timestamp: firstDeposit.time, value: safeBN(firstDeposit.amountUsd).toFixed() },
      ...history,
    ];
  }
  return history;
}

function derivePnlHistory(
  accountValueHistory: readonly VaultHistoryPoint[],
  followerEvents: readonly VaultLedgerEvent[],
): readonly VaultHistoryPoint[] {
  const firstPoint = accountValueHistory[0];
  if (!firstPoint) return [];
  const initialEquity = safeBN(firstPoint.value);

  return accountValueHistory.map((point) => {
    const cashFlow = followerEvents
      .filter((event) => event.time > firstPoint.timestamp && event.time <= point.timestamp)
      .reduce((sum, event) => sum.plus(followerCashFlow(event)), safeBN(0));
    return {
      timestamp: point.timestamp,
      value: safeBN(point.value).minus(initialEquity).minus(cashFlow).toFixed(),
    };
  });
}

/**
 * 个人 vault 曲线：用 vault 排除现金流后的 PnL 与全体存取流计算 Modified Dietz 区间收益，
 * 再以 `followerState.vaultEquity` 反向锚定个人权益。个人 PnL 恒由个人权益减真实净现金流得到。
 */
export function deriveVaultPersonalPerformance(
  detail: VaultDetail,
  followerLedger: readonly VaultLedgerEvent[],
  vaultLedger: readonly VaultLedgerEvent[],
): VaultPersonalPerformance | null {
  const followerState = detail.followerState;
  if (!followerState) return null;

  const followerEvents = followerLedger
    .filter((event) => isVaultEvent(event, detail.id))
    .sort((left, right) => left.time - right.time);
  const firstDeposit = followerEvents.find(
    (event) => event.kind === "deposit" && event.time === followerState.vaultEntryTime,
  );
  if (!firstDeposit) return null;

  const vaultEvents = vaultLedger
    .filter((event) => isVaultEvent(event, detail.id))
    .sort((left, right) => left.time - right.time);
  const portfolio = detail.portfolio.flatMap((snapshot) => {
    const accountValueHistory = deriveAccountValueHistory(
      detail,
      snapshot,
      followerEvents,
      vaultEvents,
    );
    if (!accountValueHistory || accountValueHistory.length < 2) return [];
    return [
      {
        range: snapshot.range,
        accountValueHistory,
        pnlHistory: derivePnlHistory(accountValueHistory, followerEvents),
        volumeUsd: "0",
      },
    ];
  });
  if (portfolio.length === 0) return null;

  return {
    portfolio,
    allTimePnlUsd: safeBN(followerState.allTimePnlUsd).toFixed(),
    unrealizedPnlUsd: safeBN(followerState.pnlUsd).toFixed(),
  };
}
