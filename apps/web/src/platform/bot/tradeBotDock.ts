import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { ChatAttachment } from "@sigla/bot";
import { MAX_CHAT_ATTACHMENTS } from "@sigla/bot/shell";

/**
 * 交易页下单栏的 Bot tab 状态（SIGLA-1816，ADR-0201 §1）：
 * - `tab`：`Order` / `Bot`，记住用户上次停在哪个；
 * - `botId`：Bot tab 里选中的 bot（外部入口——⌘J / 左栏头像 / 行入口——可带上，记住上次）；
 * - `attachments`：行入口带来的显式上下文附件（持仓 / 挂单），随下一条消息发出后清空。当前 coin 的附件由
 *   Bot tab 自己从活跃市场派生，不进 store。
 * 只存领域 ID（ADR-0197 §3）。
 */
export type OrderPanelTab = "order" | "bot";

interface TradeBotDockState {
  tab: OrderPanelTab;
  botId: string | null;
  attachments: readonly ChatAttachment[];
  /** 行内「问 Bot」入口是否可用：交易页挂载且有 Bot 所有者会话时由 `useTradeBotEntries` 置位。 */
  entriesEnabled: boolean;
  setEntriesEnabled: (enabled: boolean) => void;
  setTab: (tab: OrderPanelTab) => void;
  selectBot: (botId: string) => void;
  /** 切到 Bot tab；可同时选中 bot、追加一个显式附件（同一对象不重复）。 */
  openBot: (options?: { botId?: string; attachment?: ChatAttachment }) => void;
  removeAttachment: (key: string) => void;
  clearAttachments: () => void;
}

export function attachmentKey(attachment: ChatAttachment): string {
  switch (attachment.kind) {
    case "coin":
    case "position":
      return `${attachment.kind}:${attachment.coin}`;
    case "order":
      return `order:${attachment.coin}:${String(attachment.oid)}`;
    case "trader":
      return `trader:${attachment.address}`;
  }
}

/** 显式附件（行入口）的上限：单条消息上限留出一个位置给自动带的当前 coin，合计不超过 `MAX_CHAT_ATTACHMENTS`。 */
const MAX_EXPLICIT_ATTACHMENTS = MAX_CHAT_ATTACHMENTS - 1;

/** 追加显式附件：已有同键的不重复；超过上限时挤掉最早的。 */
export function appendAttachment(
  list: readonly ChatAttachment[],
  attachment: ChatAttachment,
): readonly ChatAttachment[] {
  const key = attachmentKey(attachment);
  const rest = list.filter((item) => attachmentKey(item) !== key);
  return [...rest, attachment].slice(-MAX_EXPLICIT_ATTACHMENTS);
}

export const useTradeBotDock = create<TradeBotDockState>()(
  persist(
    (set) => ({
      tab: "order",
      botId: null,
      attachments: [],
      entriesEnabled: false,
      setEntriesEnabled: (entriesEnabled) => set({ entriesEnabled }),
      setTab: (tab) => set({ tab }),
      selectBot: (botId) => set({ botId }),
      openBot: (options) =>
        set((state) => ({
          tab: "bot",
          botId: options?.botId ?? state.botId,
          attachments:
            options?.attachment === undefined
              ? state.attachments
              : appendAttachment(state.attachments, options.attachment),
        })),
      removeAttachment: (key) =>
        set((state) => ({
          attachments: state.attachments.filter((item) => attachmentKey(item) !== key),
        })),
      clearAttachments: () => set({ attachments: [] }),
    }),
    {
      name: "sigla-trade-bot-dock",
      storage: typeof window === "undefined" ? undefined : createJSONStorage(() => localStorage),
      partialize: (state) => ({ tab: state.tab, botId: state.botId }),
    },
  ),
);
