import { useSyncExternalStore } from "react";

/**
 * 一次发布 = 下单票 + 它为之建的那个市场（owner）。
 *
 * 票在 layout effect 里发布，晚于同一次渲染里的消费方：切市场那一帧 scope 里还是旧票。
 * 消费方按 owner 比对当前活跃市场，旧票读作「未发布」——否则旧市场的 BBO / mid 会被配上
 * 新市场的 formatter（kPEPE 1e-6 价差按 ETH 规则截成 0 → 抛 RangeError，SIGLA-1236）。
 */
export interface OrderTicketPublication<T> {
  readonly owner: string;
  readonly value: T;
}

export interface OrderTicketScope<T> {
  readonly getSnapshot: () => OrderTicketPublication<T> | null;
  readonly publish: (owner: string, value: T) => () => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/** `owner` = 本次渲染的活跃市场标识；`null` = 该 kind 当前没有活跃市场。 */
export type OrderTicketContextSource<T> =
  | { readonly direct: T | null }
  | { readonly scope: OrderTicketScope<T>; readonly owner: string | null };

const getEmptySnapshot = (): null => null;
const subscribeToEmptyScope = (): (() => void) => () => undefined;

export function createOrderTicketScope<T>(): OrderTicketScope<T> {
  let current: OrderTicketPublication<T> | null = null;
  const listeners = new Set<() => void>();

  const setCurrent = (publication: OrderTicketPublication<T> | null): void => {
    if (Object.is(current, publication)) return;
    current = publication;
    listeners.forEach((listener) => {
      listener();
    });
  };

  return {
    getSnapshot: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish: (owner, value) => {
      const publication = { owner, value };
      setCurrent(publication);
      return () => {
        if (Object.is(current, publication)) setCurrent(null);
      };
    },
  };
}

export function useOrderTicketContextValue<T>(
  source: OrderTicketContextSource<T> | null,
): T | null {
  const scope = source !== null && "scope" in source ? source.scope : null;
  const publication = useSyncExternalStore(
    scope?.subscribe ?? subscribeToEmptyScope,
    scope?.getSnapshot ?? getEmptySnapshot,
    scope?.getSnapshot ?? getEmptySnapshot,
  );
  if (source === null) return null;
  if ("direct" in source) return source.direct;
  return publication !== null && publication.owner === source.owner ? publication.value : null;
}
