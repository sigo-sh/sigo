// 分享卡片的 `CardSlot` 注册表（ADR-0365 §4）：私信与群聊共用同一组 `social/*` 卡片 kind。
// 载荷坏了（卡片已不可用）画虚线占位；未注册的 kind 也走同一个兜底。
import { Trans } from "@lingui/react/macro";

import { DIRECT_CHAT_CARD_KINDS, directChatCardOf } from "@sigla/social/shell";
import type { ChatCardRegistry } from "@sigla/widgets/chat";

import { DmCard } from "./DmCard";

export const SOCIAL_CARD_REGISTRY: ChatCardRegistry = {
  renderers: Object.fromEntries(
    DIRECT_CHAT_CARD_KINDS.map((kind) => [
      kind,
      (payload: unknown) => {
        const card = directChatCardOf(payload);
        return card === null ? <DmCardUnavailable /> : <DmCard card={card} />;
      },
    ]),
  ),
  fallback: () => <DmCardUnavailable />,
};

/** 分享卡载荷已不可用（SIGLA-2145）：虚线占位。 */
export function DmCardUnavailable() {
  return (
    <div
      data-testid="dm-card-unavailable"
      className="text-caption text-muted-foreground rounded-surface border-hair border border-dashed px-3 py-2"
    >
      <Trans>This shared card is no longer available.</Trans>
    </div>
  );
}
