// ⌘K 的「Ask a bot」文案与预填请求（SIGLA-2111 / ADR-0251）：按意图给出同一套
// 标题 / 副文案 / 首条消息，面板只渲染，不再在 JSX 里连三元。地址类意图带交易员附件。
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import { asAddress, type Address } from "@sigla/shared-kernel";
import type { SearchIntent } from "@sigla/unified-search";
import { shortTraderAddress } from "@sigla/users/shell";

export interface AskBotRequest {
  readonly prompt: string;
  /** 地址类意图：把交易员作为附件带进首条消息（userId 只有 Sigla 用户才有）。 */
  readonly trader?: { readonly address: Address; readonly userId?: string };
}

export interface AskBotCopy {
  readonly request: AskBotRequest;
  readonly title: string;
  readonly secondary: string;
}

/** `null` = 这一档意图不出 Ask（空态 / `@` 后为空）。 */
export function askBotCopyOf(
  intent: SearchIntent,
  i18n: I18n,
  addressUserId: string | null,
): AskBotCopy | null {
  switch (intent.kind) {
    case "empty":
      return null;
    case "text":
      return {
        request: { prompt: intent.query },
        title: i18n._(msg`Ask a bot`),
        secondary: `“${intent.query}”`,
      };
    case "users": {
      if (intent.query.trim() === "") return null;
      const prompt = i18n._(msg({ message: `Find traders like @${ph({ query: intent.query })}` }));
      return { request: { prompt }, title: i18n._(msg`Ask a bot`), secondary: prompt };
    }
    case "address":
      return {
        request: {
          prompt: i18n._(msg`Analyze this trader’s trading style and current positions`),
          trader: {
            address: asAddress(intent.address),
            ...(addressUserId === null ? {} : { userId: addressUserId }),
          },
        },
        title: i18n._(msg`Ask a bot about this trader`),
        secondary: `“${shortTraderAddress(intent.address)}”`,
      };
  }
}
