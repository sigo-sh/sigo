import type { AccountAbstractionMode } from "@sigla/account";

import type { LendingAccountState, LendingReserve } from "../domain/LendingModels";
import {
  projectEarnTables,
  type EarnSpotBalance,
  type EarnTables,
  type LendingTokenMetadata,
} from "./earnTables";

/** 表格区展示三态；error 的 `diagnostic` 只在投影本身抛错（数据不完整）时有值，查询失败时为 undefined。 */
export type EarnTablesView =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly tables: EarnTables }
  | { readonly kind: "error"; readonly diagnostic: Error | undefined };

export interface EarnTablesState {
  /** 投影成功的表格（页头动作与弹窗候选消费）；未就绪或投影失败 ⇒ undefined。 */
  readonly tables: EarnTables | undefined;
  readonly view: EarnTablesView;
}

/** 壳从各查询拿到的数据与状态位（React Query 形状的子集）。 */
interface EarnTablesSource<Data> {
  readonly data: Data;
  readonly isError: boolean;
}

/**
 * Earn 表格三态投影（两壳共用）。
 * - loading：reserves 未到、spot metadata 加载中，或已登录但账户模式未到（且未失败）。
 * - error：reserves / spot metadata / 账户模式任一查询失败，或 `projectEarnTables` 抛错
 *   （可诊断的数据不完整，不抛到渲染层）。
 * - Spot 余额加载中或失败 ⇒ 按 unknown 进投影（行内 Supply fail closed），不阻塞表格。
 * 查询失败但投影仍成功时 `tables` 照常给出（页头动作不因 metadata 刷新失败而全灭），只有 `view` 转 error。
 */
export function projectEarnTablesState(input: {
  readonly address: string | undefined;
  readonly reserves: EarnTablesSource<ReadonlyArray<LendingReserve> | undefined>;
  readonly tokens: EarnTablesSource<ReadonlyArray<LendingTokenMetadata>> & {
    readonly isLoading: boolean;
  };
  readonly accountMode: EarnTablesSource<AccountAbstractionMode | undefined>;
  readonly account: LendingAccountState | undefined;
  readonly spotBalances: EarnTablesSource<ReadonlyArray<EarnSpotBalance>> & {
    readonly isLoading: boolean;
  };
  /** 网络级借款闸：壳注入 `NetworkConfig.isManualBorrowEnabled()`（ADR-0165 §5）。 */
  readonly manualBorrowEnabled: boolean;
}): EarnTablesState {
  const { reserves, tokens, accountMode, spotBalances } = input;
  const modePending =
    input.address !== undefined && accountMode.data === undefined && !accountMode.isError;
  const pending = tokens.isLoading || modePending;
  const projected = projectTables();
  const sourceFailed = reserves.isError || tokens.isError || accountMode.isError;

  if (sourceFailed || projected.kind === "error") {
    return {
      tables: projected.kind === "ready" ? projected.tables : undefined,
      view: { kind: "error", diagnostic: projected.kind === "error" ? projected.error : undefined },
    };
  }
  if (projected.kind === "loading") return { tables: undefined, view: { kind: "loading" } };
  return { tables: projected.tables, view: { kind: "ready", tables: projected.tables } };

  function projectTables():
    | { readonly kind: "loading" }
    | { readonly kind: "ready"; readonly tables: EarnTables }
    | { readonly kind: "error"; readonly error: Error } {
    const reserveList = reserves.data;
    if (reserveList === undefined || pending) return { kind: "loading" };
    try {
      return {
        kind: "ready",
        tables: projectEarnTables({
          reserves: reserveList,
          tokens: tokens.data,
          account: input.account,
          accountMode: accountMode.data,
          spotBalances:
            spotBalances.isLoading || spotBalances.isError ? undefined : spotBalances.data,
          manualBorrowEnabled: input.manualBorrowEnabled,
        }),
      };
    } catch (error) {
      return { kind: "error", error: error instanceof Error ? error : new Error(String(error)) };
    }
  }
}
