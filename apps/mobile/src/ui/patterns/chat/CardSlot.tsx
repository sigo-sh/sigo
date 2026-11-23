// 卡片插槽（统一聊天界面 ADR-0365 §4，mobile）：界面不认识任何 context 的卡片，壳按 kind
// （`social/position`、`bot/proposal` …）注册渲染器。没注册的 kind 画壳给的兜底（缺省不画），不猜载荷。
import { createContext, use, type ReactNode } from "react";

export type ChatCardRenderer = (payload: unknown) => ReactNode;

export interface ChatCardRegistry {
  readonly renderers: Readonly<Record<string, ChatCardRenderer>>;
  /** 没注册的 kind 怎么画（缺省 = 不画）。 */
  readonly fallback?: (kind: string) => ReactNode;
}

const CardRegistryContext = createContext<ChatCardRegistry>({ renderers: {} });

export function ChatCardRegistryProvider({
  registry,
  children,
}: {
  readonly registry: ChatCardRegistry;
  readonly children: ReactNode;
}) {
  return <CardRegistryContext value={registry}>{children}</CardRegistryContext>;
}

export function CardSlot({ kind, payload }: { readonly kind: string; readonly payload: unknown }) {
  const registry = use(CardRegistryContext);
  const render = Object.hasOwn(registry.renderers, kind) ? registry.renderers[kind] : undefined;
  if (render !== undefined) return render(payload);
  return registry.fallback?.(kind) ?? null;
}
