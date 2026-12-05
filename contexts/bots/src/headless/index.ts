import type {
  ActiveBotTurn,
  BotConversationItem,
  BotDocument,
  BotStreamEvent,
  BotSummary,
  GetBotResponse,
} from "../contract.ts";

/** Pure reducer state for a Bot conversation subscribed to `/api/bots/stream`. */
export interface BotConversationViewState {
  readonly bot: BotSummary | undefined;
  readonly items: readonly BotConversationItem[];
  readonly documents: readonly BotDocument[];
  readonly activeTurn: ActiveBotTurn | null;
  readonly deleted: boolean;
}

export function initialBotConversationViewState(
  initial?: GetBotResponse,
): BotConversationViewState {
  if (!initial) {
    return {
      bot: undefined,
      items: [],
      documents: [],
      activeTurn: null,
      deleted: false,
    };
  }
  return {
    bot: initial.bot,
    items: initial.items,
    documents: initial.documents,
    activeTurn: initial.activeTurn,
    deleted: false,
  };
}

/** Pure reducer applying an incoming `BotStreamEvent` to a Bot conversation view state. */
export function applyBotConversationEvent(
  state: BotConversationViewState,
  botId: string,
  event: BotStreamEvent,
): BotConversationViewState {
  switch (event.kind) {
    case "snapshot": {
      if (event.conversation && event.conversation.bot.id === botId) {
        return initialBotConversationViewState(event.conversation);
      }
      const matched = event.bots.find((item) => item.id === botId);
      if (!matched) return state;
      return { ...state, bot: matched };
    }
    case "bots_updated": {
      const matched = event.bots.find((item) => item.id === botId);
      if (!matched) return state;
      return { ...state, bot: matched };
    }
    case "conversation_item": {
      if (event.botId !== botId) return state;
      if (state.items.some((existing) => existing.seq === event.item.seq)) {
        return state;
      }
      const nextItems = [...state.items, event.item].sort((a, b) => a.seq - b.seq);
      return {
        ...state,
        items: nextItems,
      };
    }
    case "turn_delta": {
      if (event.botId !== botId) return state;
      return {
        ...state,
        activeTurn: {
          turnId: event.turnId,
          startedAt: state.activeTurn?.startedAt ?? Date.now(),
          partialText: event.text,
        },
      };
    }
    case "turn_finished": {
      if (event.botId !== botId) return state;
      return {
        ...state,
        bot: event.bot,
        activeTurn: null,
      };
    }
    case "documents_updated": {
      if (event.botId !== botId) return state;
      return {
        ...state,
        bot: event.bot,
        documents: event.documents,
      };
    }
    case "bot_deleted": {
      if (event.botId !== botId) return state;
      return {
        ...state,
        activeTurn: null,
        deleted: true,
      };
    }
    case "heartbeat":
      return state;
  }
}
