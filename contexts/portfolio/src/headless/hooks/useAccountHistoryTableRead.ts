// 单张历史表的读状态接线（SIGLA-519）—— 把一条权威 query 的状态翻成 `AccountHistoryRead`，
// 并管住只打中这条 query 的 Retry 单飞。
//
// 归约规则全在 `application/accountHistoryRead.ts`（纯函数、可单测）；本 hook 只做接线 + 单飞。
// 它对「行从哪来」不置可否（入参就是已投影好的行），故换一条数据通路时（SIGLA-517 会重写
// History 的取数）状态 seam 原样可用。
import { useRef, useState } from "react";

import type { Address } from "@sigla/shared-kernel";

import {
  resolveAccountHistoryRead,
  type AccountHistoryJoinRead,
  type AccountHistoryRead,
} from "../../application/accountHistoryRead";

export interface AccountHistoryTableSource<TRow> {
  readonly identity: Address | undefined;
  /** 已投影的展示行（平台中立视图模型）。 */
  readonly rows: ReadonlyArray<TRow>;
  /** 该表权威 query 是否已有成功返回。传 `query.data !== undefined`，别传 `rows.length > 0`。 */
  readonly hasSnapshot: boolean;
  readonly isError: boolean;
  /** **只有这张表**那条 query 的 refetch；扇出到别的来源会让一次 Retry 变成整屏重取。 */
  readonly refetch: () => Promise<unknown>;
  /** 投影所依赖的联表输入（perp markets）及其定向 refetch。见 `AccountHistoryJoinRead`。 */
  readonly join: AccountHistoryJoinRead & { readonly refetch: () => Promise<unknown> };
}

export function useAccountHistoryTableRead<TRow>(
  source: AccountHistoryTableSource<TRow>,
): AccountHistoryRead<TRow> {
  // 单飞令牌取 read identity：切钱包时旧的重试标记必须失效，否则新身份下按钮开局就是禁用的。
  const token = source.identity;
  const [pendingRetryToken, setPendingRetryToken] = useState<Address>();
  // 重入守卫读 ref 而不是渲染期 state：同一个闭包在重渲染前被连点两次时 state 还是旧值。
  const pendingRetryRef = useRef<Address>(undefined);
  const isRetrying = token !== undefined && pendingRetryToken === token;

  const retry = () => {
    if (token === undefined || pendingRetryRef.current === token) return;
    pendingRetryRef.current = token;
    setPendingRetryToken(token);
    // 只重取当前失败的来源：表 query 好端端的却跟着抖，等于把一次定向 Retry 变成整屏重取。
    void Promise.allSettled([
      source.isError ? source.refetch() : undefined,
      source.join.isError ? source.join.refetch() : undefined,
      // 两条都没报错（例如联表输入还在路上）时仍重取本表，保证 Retry 永远做点什么。
      source.isError || source.join.isError ? undefined : source.refetch(),
    ]).then(() => {
      // 失败后仍要回到可再次 Retry 的状态，故无论成败都清标记（成功与否由 query 状态自己说）。
      if (pendingRetryRef.current === token) pendingRetryRef.current = undefined;
      setPendingRetryToken((current) => (current === token ? undefined : current));
    });
  };

  // eslint-disable-next-line react-hooks/refs -- `retry` 只在事件回调里解引用 `pendingRetryRef`；这里只是把闭包放进返回值，渲染期不读它
  return resolveAccountHistoryRead({
    identity: source.identity,
    rows: source.rows,
    hasSnapshot: source.hasSnapshot,
    isError: source.isError,
    join: { isReady: source.join.isReady, isError: source.join.isError },
    recovery: { retry, isRetrying },
  });
}
