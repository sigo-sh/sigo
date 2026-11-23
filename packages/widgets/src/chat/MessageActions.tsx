// 一条消息的悬停操作菜单（ADR-0365 §4，web；mobile 是长按菜单）：入口只按来源算好的 `actions` 显示，界面不判权限。
// 首行快捷表情 + 「+」开更多表情；下面 Reply / Edit / 撤回 / 举报。只能删本地未送达记录时（`discard`）菜单里只有 Delete。
// 排版承私信稿（SIGLA-2148 定稿，`web-dm` artboard）。
import { useState, type ReactNode } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  BookmarkPlus,
  Copy,
  CornerUpLeft,
  Flag,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  UserRound,
} from "lucide-react";

import type { ChatAction, ChatReaction } from "@sigla/chat-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@sigla/uikit/ui/popover";

/** 完整表情面板的常用集（web popover；mobile 走系统表情键盘）。 */
const MORE_REACTIONS = [
  "🔥",
  "🎯",
  "🚀",
  "👀",
  "😅",
  "😡",
  "🤔",
  "🙌",
  "💯",
  "✅",
  "❌",
  "🤝",
  "🥲",
  "🫡",
] as const;

const ITEM = "text-body h-8 w-full justify-start gap-2.5 px-2.5 font-normal";
const DESTRUCTIVE_ITEM = cn(ITEM, "text-destructive hover:bg-fill hover:text-destructive");

export interface MessageActionLabels {
  /** 撤回项（私信 Unsend…，群 Delete…）。 */
  readonly remove?: string;
  /** 举报作者项（群 Report @user…）。 */
  readonly reportAuthor?: string;
  /** 存为技能项（bot Save as skill）。 */
  readonly saveSkill?: string;
}

export function MessageActions({
  actions,
  reactions,
  mine,
  quickReactions,
  labels,
  menuExtras,
  onAction,
  onReact,
}: {
  readonly actions: readonly ChatAction[];
  /** 这条已有的表情（快捷表情的选中态）。 */
  readonly reactions: readonly ChatReaction[];
  readonly mine: boolean;
  /** 首行快捷表情（来源给，两壳共用一份）。 */
  readonly quickReactions: readonly string[];
  readonly labels?: MessageActionLabels;
  /** 来源特有的菜单项（群：置顶 / staff 处置）；渲染在标准项之后，`close` 收起菜单。 */
  readonly menuExtras?: (close: () => void) => ReactNode;
  readonly onAction: (action: ChatAction) => void;
  readonly onReact: (emoji: string) => void;
}) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const has = (action: ChatAction) => actions.includes(action);
  const namedReactions: Readonly<Record<string, string>> = {
    "👍": t`Like`,
    "❤️": t`Love`,
    "😂": t`Haha`,
    "😮": t`Wow`,
    "😢": t`Sad`,
    "🙏": t`Thanks`,
  };
  const reactionLabel = (emoji: string) =>
    namedReactions[emoji] ?? i18n._(msg({ message: `React with ${ph({ emoji })}` }));
  const activeOf = (emoji: string) =>
    reactions.some((reaction) => reaction.emoji === emoji && reaction.mine);
  const close = () => {
    setOpen(false);
    setMoreOpen(false);
  };
  const react = (emoji: string) => {
    close();
    onReact(emoji);
  };
  const run = (action: ChatAction) => {
    close();
    onAction(action);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setMoreOpen(false);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="small"
          iconOnly
          variant="ghost"
          data-testid="chat-message-actions"
          aria-label={t`Message actions`}
          className="text-muted-foreground hover:text-foreground size-[26px] opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
        >
          <MoreHorizontal />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        role="menu"
        aria-label={t`Message actions`}
        align={mine ? "end" : "start"}
        sideOffset={6}
        className="w-[248px] overflow-clip"
      >
        {has("discard") ? (
          <Button
            type="button"
            variant="ghost"
            role="menuitem"
            data-testid="chat-action-discard"
            leftIcon={<Trash2 />}
            className={DESTRUCTIVE_ITEM}
            onClick={() => run("discard")}
          >
            {t`Delete`}
          </Button>
        ) : (
          <>
            {has("react") && (
              <>
                <div
                  role="group"
                  aria-label={t`React`}
                  className="flex justify-between px-0.5 pb-1.5"
                >
                  {quickReactions.map((emoji) => (
                    <Button
                      key={emoji}
                      type="button"
                      variant="ghost"
                      size="regular"
                      iconOnly
                      className={cn(
                        "text-title rounded-full p-0",
                        activeOf(emoji) ? "bg-fill" : "hover:bg-fill",
                      )}
                      data-testid={`chat-react-${emoji}`}
                      aria-label={reactionLabel(emoji)}
                      title={reactionLabel(emoji)}
                      onClick={() => react(emoji)}
                    >
                      <span aria-hidden="true">{emoji}</span>
                    </Button>
                  ))}
                  <Button
                    type="button"
                    variant="ghost"
                    size="regular"
                    iconOnly
                    className="bg-fill-2 text-muted-foreground hover:bg-fill hover:text-foreground rounded-full p-0"
                    aria-label={t`More reactions`}
                    title={t`More reactions`}
                    aria-expanded={moreOpen}
                    onClick={() => setMoreOpen((value) => !value)}
                  >
                    <Plus />
                  </Button>
                </div>
                {moreOpen && (
                  <div
                    role="group"
                    aria-label={t`More reactions`}
                    data-testid="chat-more-reactions"
                    className="border-overlay-border mb-1 grid grid-cols-7 gap-1 border-t px-0.5 pt-1.5"
                  >
                    {MORE_REACTIONS.map((emoji) => (
                      <Button
                        key={emoji}
                        type="button"
                        variant="ghost"
                        size="regular"
                        iconOnly
                        className={cn(
                          "text-body size-7 rounded-full p-0",
                          activeOf(emoji) ? "bg-fill" : "hover:bg-fill",
                        )}
                        aria-label={reactionLabel(emoji)}
                        onClick={() => react(emoji)}
                      >
                        <span aria-hidden="true">{emoji}</span>
                      </Button>
                    ))}
                  </div>
                )}
                <div className="border-overlay-border -mx-1.5 mb-1 h-px border-t" />
              </>
            )}
            {has("copy") && (
              <Button
                type="button"
                variant="ghost"
                role="menuitem"
                data-testid="chat-action-copy"
                leftIcon={<Copy />}
                className={ITEM}
                onClick={() => run("copy")}
              >
                {t`Copy`}
              </Button>
            )}
            {has("save-skill") && (
              <Button
                type="button"
                variant="ghost"
                role="menuitem"
                data-testid="chat-action-save-skill"
                leftIcon={<BookmarkPlus />}
                className={ITEM}
                onClick={() => run("save-skill")}
              >
                {labels?.saveSkill ?? t`Save as skill`}
              </Button>
            )}
            {has("reply") && (
              <Button
                type="button"
                variant="ghost"
                role="menuitem"
                data-testid="chat-action-reply"
                leftIcon={<CornerUpLeft />}
                className={ITEM}
                onClick={() => run("reply")}
              >
                {t`Reply`}
              </Button>
            )}
            {has("edit") && (
              <Button
                type="button"
                variant="ghost"
                role="menuitem"
                data-testid="chat-action-edit"
                leftIcon={<Pencil />}
                className={ITEM}
                onClick={() => run("edit")}
              >
                {t`Edit`}
              </Button>
            )}
            {has("remove") && (
              <Button
                type="button"
                variant="ghost"
                role="menuitem"
                data-testid="chat-action-remove"
                leftIcon={<Trash2 />}
                className={DESTRUCTIVE_ITEM}
                onClick={() => run("remove")}
              >
                {labels?.remove ?? t`Unsend…`}
              </Button>
            )}
            {has("report") && (
              <Button
                type="button"
                variant="ghost"
                role="menuitem"
                data-testid="chat-action-report"
                leftIcon={<Flag />}
                className={DESTRUCTIVE_ITEM}
                onClick={() => run("report")}
              >
                {t`Report…`}
              </Button>
            )}
            {has("report-author") && (
              <Button
                type="button"
                variant="ghost"
                role="menuitem"
                data-testid="chat-action-report-author"
                leftIcon={<UserRound />}
                className={DESTRUCTIVE_ITEM}
                onClick={() => run("report-author")}
              >
                {labels?.reportAuthor ?? t`Report sender…`}
              </Button>
            )}
            {menuExtras?.(close)}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
