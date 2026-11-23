import {
  isCandleInterval,
  type Candle,
  type CandleInterval,
  type CandleSnapshotRequest,
} from "@sigla/shared-kernel";

export const CANDLE_BRIDGE_TAG = "HL_CANDLE_BRIDGE";

export type CandleBridgeRequest =
  | {
      readonly tag: typeof CANDLE_BRIDGE_TAG;
      readonly session: string;
      readonly kind: "snapshot";
      readonly requestId: string;
      readonly request: CandleSnapshotRequest;
    }
  | {
      readonly tag: typeof CANDLE_BRIDGE_TAG;
      readonly session: string;
      readonly kind: "subscribe";
      readonly subscriptionId: string;
      readonly coin: string;
      readonly interval: CandleInterval;
    }
  | {
      readonly tag: typeof CANDLE_BRIDGE_TAG;
      readonly session: string;
      readonly kind: "unsubscribe";
      readonly subscriptionId: string;
    };

export type CandleBridgeDelivery =
  | {
      readonly session: string;
      readonly kind: "snapshot";
      readonly requestId: string;
      readonly candles: ReadonlyArray<Candle>;
    }
  | {
      readonly session: string;
      readonly kind: "snapshotError";
      readonly requestId: string;
      readonly message: string;
    }
  | {
      readonly session: string;
      readonly kind: "candle";
      readonly subscriptionId: string;
      readonly candle: Candle;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** WebView → RN 的唯一 candle bridge 边界校验。 */
export function parseCandleBridgeRequest(raw: string): CandleBridgeRequest | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || value.tag !== CANDLE_BRIDGE_TAG || typeof value.session !== "string") {
    return undefined;
  }

  if (value.kind === "unsubscribe" && typeof value.subscriptionId === "string") {
    return {
      tag: CANDLE_BRIDGE_TAG,
      session: value.session,
      kind: "unsubscribe",
      subscriptionId: value.subscriptionId,
    };
  }
  if (
    value.kind === "subscribe" &&
    typeof value.subscriptionId === "string" &&
    typeof value.coin === "string" &&
    isCandleInterval(value.interval)
  ) {
    return {
      tag: CANDLE_BRIDGE_TAG,
      session: value.session,
      kind: "subscribe",
      subscriptionId: value.subscriptionId,
      coin: value.coin,
      interval: value.interval,
    };
  }
  if (
    value.kind !== "snapshot" ||
    typeof value.requestId !== "string" ||
    !isRecord(value.request) ||
    typeof value.request.coin !== "string" ||
    !isCandleInterval(value.request.interval) ||
    typeof value.request.startTime !== "number" ||
    (value.request.endTime !== undefined && typeof value.request.endTime !== "number")
  ) {
    return undefined;
  }
  return {
    tag: CANDLE_BRIDGE_TAG,
    session: value.session,
    kind: "snapshot",
    requestId: value.requestId,
    request: {
      coin: value.request.coin,
      interval: value.request.interval,
      startTime: value.request.startTime,
      ...(value.request.endTime !== undefined ? { endTime: value.request.endTime } : {}),
    },
  };
}

/** RN → WebView；JSON 作为 JS 值注入，不拼接任何未转义字段。 */
export function deliverCandleBridgeJs(delivery: CandleBridgeDelivery): string {
  return `window.__siglaCandleBridge && window.__siglaCandleBridge.receive(${JSON.stringify(delivery)}); true;`;
}
