// 新建 / 编辑 bot 的弹窗（SIGLA-1815，port 自 mobile `BotFormSheet` + `BotAvatarPicker`）：名字 1~32 + 职能说明 ≤ 4000
// （上限常量与服务端同源，`@sigla/bot`），头像（形状 × 颜色）选择器默认收起。无凭证也能建空白 bot。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";

import {
  useCreateBot,
  useUpdateBot,
  type BotApiFailure,
  type BotAvatar as BotAvatarValue,
  type BotOwnerSession,
  type BotView,
} from "@sigla/bot";
import {
  BOT_AVATAR_COLORS,
  BOT_AVATAR_SHAPES,
  BOT_INSTRUCTIONS_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  BotApiError,
  randomBotAvatar,
} from "@sigla/bot/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useBotSkills } from "@sigla/skills";
import { skillsAvailableToBot } from "@sigla/skills/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { Textarea } from "@sigla/uikit/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

import { BotAvatar } from "@/platform/bot/BotAvatar";
import { botAvatarFill } from "@/platform/bot/botAvatarPalette";

export interface BotFormDialogProps {
  readonly session: BotOwnerSession;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** 不传 = 新建。 */
  readonly bot?: BotView;
  /** 建好 / 存好后的 bot id。 */
  readonly onSaved?: (botId: string) => void;
}

function useBotFailureMessage(): (failure: BotApiFailure) => string {
  const { t } = useLingui();
  return (failure) => {
    switch (failure) {
      case "validation_error":
        return t`Check the name and instructions, then try again.`;
      case "bot_not_found":
        return t`This bot no longer exists.`;
      case "session_invalid":
        return t`Your sign-in has expired. Sign in again to continue.`;
      case "owner_storage_full":
        return t`Bot storage is full. Delete bots or files you no longer need, then try again.`;
      case "paused":
      case "connection_not_found":
      case "builtin_connection":
      case "alias_taken":
      case "connection_limit":
      case "draft_not_found":
      case "run_not_found":
      case "approval_not_pending":
      case "credential_unavailable":
      case "needs_authorization":
      case "unknown":
        return t`Couldn’t reach Bot. Check your connection and try again.`;
    }
  };
}

function failureOf(error: unknown): BotApiFailure | null {
  if (error == null) return null;
  return error instanceof BotApiError ? error.failure : "unknown";
}

/** 读屏名：形状 / 颜色名是封闭集合，逐个给译文（en 源文兼 msgid）。 */
function useAvatarNames() {
  const { t } = useLingui();
  return {
    shape: {
      coin: t`Coin`,
      candles: t`Candles`,
      bull: t`Bull`,
      bear: t`Bear`,
      diamond: t`Diamond`,
      rocket: t`Rocket`,
      bolt: t`Lightning`,
      shield: t`Shield`,
      bell: t`Bell`,
      hourglass: t`Hourglass`,
      pie: t`Pie chart`,
      trend: t`Uptrend`,
      whale: t`Whale`,
      goldbar: t`Gold bar`,
      coins: t`Coins`,
    },
    color: {
      red: t`Red`,
      orange: t`Orange`,
      amber: t`Amber`,
      green: t`Green`,
      teal: t`Teal`,
      cyan: t`Cyan`,
      blue: t`Blue`,
      indigo: t`Indigo`,
      violet: t`Violet`,
      fuchsia: t`Fuchsia`,
      pink: t`Pink`,
      slate: t`Slate`,
    },
  } as const;
}

function BotAvatarPicker({
  value,
  onChange,
}: {
  readonly value: BotAvatarValue;
  readonly onChange: (avatar: BotAvatarValue) => void;
}) {
  const { t } = useLingui();
  const names = useAvatarNames();
  return (
    <div className="flex flex-col gap-2" data-testid="bot-avatar-picker">
      <span className="text-muted-foreground text-label">{t`Look`}</span>
      <ToggleGroup
        type="single"
        aria-label={t`Shape`}
        value={value.shape}
        onValueChange={(shape) => {
          if (shape) onChange({ ...value, shape: shape as BotAvatarValue["shape"] });
        }}
        spacing={1}
        className="grid w-full grid-cols-8 justify-items-center"
      >
        {BOT_AVATAR_SHAPES.map((shape) => (
          <ToggleGroupItem
            key={shape}
            value={shape}
            aria-label={names.shape[shape]}
            data-testid={`bot-avatar-shape-${shape}`}
            className="rounded-control data-[state=on]:bg-fill-2 data-[state=on]:ring-foreground h-11 w-full p-0 data-[state=on]:ring-2"
          >
            <BotAvatar avatar={{ shape, color: value.color }} size={30} />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ToggleGroup
        type="single"
        aria-label={t`Color`}
        value={value.color}
        onValueChange={(color) => {
          if (color) onChange({ ...value, color: color as BotAvatarValue["color"] });
        }}
        spacing={1}
        className="grid w-full grid-cols-12 justify-items-center pt-2"
      >
        {BOT_AVATAR_COLORS.map((color) => (
          <ToggleGroupItem
            key={color}
            value={color}
            aria-label={names.color[color]}
            data-testid={`bot-avatar-color-${color}`}
            className="data-[state=on]:ring-foreground size-8 rounded-full p-0 data-[state=on]:ring-2"
          >
            <span
              className="size-6 rounded-full"
              style={{ backgroundColor: botAvatarFill(color) }}
            />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

export function BotFormDialog({ open, onOpenChange, ...rest }: BotFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="default" data-testid="bot-form-dialog">
        {/* 每次打开重挂表单，草稿不跨开合残留 */}
        {open ? <BotForm onOpenChange={onOpenChange} {...rest} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function BotForm({ session, bot, onSaved, onOpenChange }: Omit<BotFormDialogProps, "open">) {
  const { t } = useLingui();
  const failureMessage = useBotFailureMessage();
  const create = useCreateBot(session);
  const update = useUpdateBot(session);
  const [name, setName] = useState(bot?.name ?? "");
  const [instructions, setInstructions] = useState(bot?.instructions ?? "");
  // 新建给随机初值，免得列表里一排同样的头像
  const [avatar, setAvatar] = useState(() => bot?.avatar ?? randomBotAvatar());
  // 新建直接展开形状与颜色；编辑沿用「Change look」折叠
  const creating = bot === undefined;
  const [picking, setPicking] = useState(false);

  const trimmedName = name.trim();
  const valid = trimmedName.length > 0 && trimmedName.length <= BOT_NAME_MAX_LENGTH;
  const saving = create.isPending || update.isPending;
  const failure = failureOf(create.error ?? update.error);

  const done = (botId: string) => {
    onOpenChange(false);
    onSaved?.(botId);
  };
  const submit = () => {
    if (!valid || saving) return;
    // 新建不问任务描述（空串服务端接受），去聊天里说
    const input = { name: trimmedName, instructions: instructions.trim(), avatar };
    if (bot === undefined) create.mutate(input, { onSuccess: (saved) => done(saved.botId) });
    else
      update.mutate(
        { botId: bot.botId, patch: input },
        { onSuccess: (saved) => done(saved.botId) },
      );
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{bot === undefined ? t`New bot` : t`Edit bot`}</DialogTitle>
        <DialogDescription className="sr-only">
          {creating
            ? t`Name your bot and pick how it looks.`
            : t`Name your bot, tell it what to do and pick how it looks.`}
        </DialogDescription>
      </DialogHeader>
      <div className={creating ? "flex justify-center" : "flex items-center gap-3"}>
        <BotAvatar avatar={avatar} size={creating ? 96 : 56} />
        {creating ? null : (
          <Button
            type="button"
            variant="ghost"
            data-testid="bot-form-change-look"
            onClick={() => setPicking(!picking)}
          >
            {picking ? t({ message: "Done", context: "bot-avatar-picker" }) : t`Change look`}
          </Button>
        )}
      </div>
      {creating || picking ? <BotAvatarPicker value={avatar} onChange={setAvatar} /> : null}
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="bot-form-name">{t`Name`}</FieldLabel>
          <Input
            id="bot-form-name"
            data-testid="bot-form-name"
            value={name}
            maxLength={BOT_NAME_MAX_LENGTH}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        {creating ? (
          <p className="text-muted-foreground text-label">
            {t`Next, tell it what to do in its chat.`}
          </p>
        ) : (
          <Field>
            <FieldLabel htmlFor="bot-form-instructions">{t`What should this bot do?`}</FieldLabel>
            <Textarea
              id="bot-form-instructions"
              data-testid="bot-form-instructions"
              placeholder={t`For example: watch my BTC position and warn me when margin gets tight.`}
              value={instructions}
              maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
              onChange={(event) => setInstructions(event.target.value)}
            />
          </Field>
        )}
        {bot === undefined ? null : <BotSkillsEntry session={session} botId={bot.botId} />}
        {failure !== null ? <FieldError>{failureMessage(failure)}</FieldError> : null}
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
          {t`Cancel`}
        </Button>
        <Button type="submit" data-testid="bot-form-submit" disabled={!valid} loading={saving}>
          {bot === undefined ? t`Create` : t`Save`}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * 「Skills · N available」（ADR-0307 §11）：跳到库页按这个 bot 筛选；可见范围只在 skill 详情里改，这里不放编辑。N = 启用且这个 bot 在可见范围里的。
 */
function BotSkillsEntry({
  session,
  botId,
}: {
  readonly session: BotOwnerSession;
  readonly botId: string;
}) {
  const { locale } = useParams({ from: "/$locale" });
  const skills = useBotSkills(session, ACTIVE_MARKET_DATA_DEMAND);
  const count = skills.data === undefined ? null : skillsAvailableToBot(skills.data, botId);
  return (
    <Link
      to="/$locale/bot/skills"
      params={{ locale }}
      search={{ bot: botId }}
      className="text-body hover:bg-fill-2 rounded-control flex items-center justify-between gap-2 py-1.5"
      data-testid="bot-form-skills"
    >
      <span>
        {count === null ? <Trans>Skills</Trans> : <Trans>Skills · {count} available</Trans>}
      </span>
      <ChevronRight className="text-muted-foreground size-4" aria-hidden="true" />
    </Link>
  );
}
