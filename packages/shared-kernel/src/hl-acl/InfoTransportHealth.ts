import type { Unsubscribe } from "./HyperliquidTransport";

export type InfoTransportHealth =
  { readonly kind: "healthy" } | { readonly kind: "rate-limited"; readonly retryAt: number };

export interface InfoTransportHealthSource {
  readonly getSnapshot: () => InfoTransportHealth;
  readonly subscribe: (listener: () => void) => Unsubscribe;
}
