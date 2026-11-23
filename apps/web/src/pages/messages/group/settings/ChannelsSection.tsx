// 群设置 · Channels（admin+，自建群；照 `web-group-settings-channels` 稿）：频道列表 + 新建 / 编辑表单
// （受众 / 发言权；默认频道受众锁定、不可删；频道名命中保护词就地报错）+ 删频道确认。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Hash, Lock, Megaphone, Pencil, Trash2 } from "lucide-react";

import type {
  ChannelAudience,
  ChannelPostPolicy,
  GroupActionError,
  GroupAdmin,
  GroupChannelView,
  GroupView,
} from "@sigla/social";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@sigla/uikit/ui/input-group";
import { toast } from "@sigla/uikit/ui/sonner";

import { GroupSettingsConfirm } from "./GroupSettingsConfirm";

/** 表单：`"new"` = 新建；其余是正在编辑的频道 id；null = 收起。 */
export type ChannelFormTarget = string | null;

export function ChannelGlyph({ channel }: { readonly channel: GroupChannelView }) {
  const Icon =
    channel.audience === "staff" ? Lock : channel.postPolicy === "staff" ? Megaphone : Hash;
  return (
    <span
      aria-hidden="true"
      className="bg-fill-2 text-muted-foreground rounded-control flex size-7 shrink-0 items-center justify-center"
    >
      <Icon className="size-3.5" />
    </span>
  );
}

export function ChannelsSection({
  group,
  admin,
  form,
  onForm,
}: {
  readonly group: GroupView;
  readonly admin: GroupAdmin;
  readonly form: ChannelFormTarget;
  readonly onForm: (form: ChannelFormTarget) => void;
}) {
  const { t, i18n } = useLingui();
  const [deleting, setDeleting] = useState<GroupChannelView | null>(null);
  const [pending, setPending] = useState(false);
  const editing =
    form !== null && form !== "new"
      ? (group.channels.find((channel) => channel.channelId === form) ?? null)
      : null;
  const meta = (channel: GroupChannelView) =>
    `${channel.audience === "staff" ? t`Staff only` : t`All members`} · ${
      channel.postPolicy === "staff" ? t`Only staff can post` : t`Everyone can post`
    }`;
  return (
    <div className="flex flex-col gap-4" data-testid="group-settings-channels">
      <span className="text-body text-muted-foreground">
        {t`Channels split the conversation into topics. The default channel can’t be deleted and is always visible to all members.`}
      </span>
      {form !== null && (form === "new" || editing !== null) && (
        <ChannelForm
          key={form}
          group={group}
          channel={editing}
          admin={admin}
          onClose={() => onForm(null)}
        />
      )}
      <ul className="border-hair rounded-container divide-hair flex flex-col divide-y border">
        {group.channels.map((channel) => (
          <li
            key={channel.channelId}
            className="flex items-center gap-3 py-2.5 pr-2.5 pl-3.5"
            data-testid={`group-settings-channel-${channel.channelId}`}
          >
            <ChannelGlyph channel={channel} />
            <span className="flex min-w-0 flex-1 flex-col gap-px">
              <span className="text-body flex items-center gap-1.5 font-medium">
                {channel.name}
                {channel.isDefault && (
                  <span className="text-caption bg-fill-2 text-muted-foreground rounded-full px-1.5 font-medium">
                    {t`Default`}
                  </span>
                )}
              </span>
              <span className="text-label text-muted-foreground">{meta(channel)}</span>
            </span>
            <Button
              type="button"
              size="small"
              iconOnly
              variant="ghost"
              aria-label={i18n._(msg({ message: `Edit #${ph({ name: channel.name })}` }))}
              disabled={group.archived}
              data-testid={`group-settings-channel-edit-${channel.channelId}`}
              className="text-muted-foreground"
              onClick={() => onForm(channel.channelId)}
            >
              <Pencil className="size-3.5" />
            </Button>
            {channel.isDefault ? (
              <span className="size-6.5" title={t`The default channel can’t be deleted.`} />
            ) : (
              <Button
                type="button"
                size="small"
                iconOnly
                variant="ghost"
                aria-label={i18n._(msg({ message: `Delete #${ph({ name: channel.name })}` }))}
                disabled={group.archived}
                data-testid={`group-settings-channel-delete-${channel.channelId}`}
                className="text-muted-foreground hover:text-destructive"
                onClick={() => setDeleting(channel)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </li>
        ))}
      </ul>
      <GroupSettingsConfirm
        open={deleting !== null}
        testId="group-settings-delete-channel"
        title={i18n._(msg({ message: `Delete #${ph({ name: deleting?.name ?? "" })}?` }))}
        body={t`Everyone loses access to this channel and its messages. This can’t be undone.`}
        confirmLabel={t`Delete channel`}
        variant="destructive"
        pending={pending}
        onOpenChange={(next) => !next && setDeleting(null)}
        onConfirm={() => {
          if (deleting === null) return;
          setPending(true);
          void admin.deleteChannel(deleting.channelId).then((error) => {
            setPending(false);
            setDeleting(null);
            if (error === null) toast.success(t`Channel deleted.`);
            else toast.error(t`Couldn’t delete the channel. Try again.`);
          });
        }}
      />
    </div>
  );
}

function ChannelForm({
  group,
  channel,
  admin,
  onClose,
}: {
  readonly group: GroupView;
  readonly channel: GroupChannelView | null;
  readonly admin: GroupAdmin;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const [name, setName] = useState(channel?.name ?? "");
  const [audience, setAudience] = useState<ChannelAudience>(channel?.audience ?? "members");
  const [postPolicy, setPostPolicy] = useState<ChannelPostPolicy>(
    channel?.postPolicy ?? (channel === null ? "staff" : "everyone"),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const lockAudience = channel?.isDefault === true;
  const errorText = (code: GroupActionError): string =>
    code === "PROTECTED_GROUP_NAME"
      ? t`This name isn’t available. Channel names can’t include protected words such as “Sigla”, “official” or “admin”.`
      : code === "CHANNEL_NAME_TAKEN"
        ? t`Names must be different from other channels in this group.`
        : code === "CHANNEL_LIMIT"
          ? t`This group already has the maximum channels.`
          : code === "INVALID_CHANNEL_NAME"
            ? t`Use up to 40 characters.`
            : t`Couldn’t save the channel. Try again.`;
  const submit = async () => {
    setSaving(true);
    const result =
      channel === null
        ? await admin.createChannel({ name: name.trim(), audience, postPolicy })
        : await admin.updateChannel(channel.channelId, {
            ...(name.trim() === channel.name ? {} : { name: name.trim() }),
            ...(lockAudience || audience === channel.audience ? {} : { audience }),
            ...(postPolicy === channel.postPolicy ? {} : { postPolicy }),
          });
    setSaving(false);
    if (result !== null) {
      setError(errorText(result));
      return;
    }
    toast.success(channel === null ? t`Channel created.` : t`Channel updated.`);
    onClose();
  };
  return (
    <div
      className="bg-fill-3 border-hair rounded-container flex flex-col gap-4 border p-4"
      data-testid="group-settings-channel-form"
    >
      <span className="text-body font-semibold">
        {channel === null
          ? t`New channel`
          : i18n._(msg({ message: `Edit #${ph({ name: channel.name })}` }))}
      </span>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="channel-name" className="text-label font-medium">
          {t`Channel name`}
        </label>
        <InputGroup>
          <InputGroupAddon>
            <span className="text-body text-muted-foreground">{"#"}</span>
          </InputGroupAddon>
          <InputGroupInput
            id="channel-name"
            value={name}
            aria-invalid={error !== null}
            data-testid="group-settings-channel-name"
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
          />
        </InputGroup>
        {error === null ? (
          <span className="text-caption text-muted-foreground">
            {t`Up to 40 characters. Names must be different from other channels in this group.`}
          </span>
        ) : (
          <span role="alert" className="text-caption text-destructive">
            {error}
          </span>
        )}
      </div>
      <RadioPair
        label={t`Who can see it`}
        value={audience}
        disabled={lockAudience}
        options={[
          {
            value: "members",
            label: t`All members`,
            hint:
              group.visibility === "private"
                ? t`Everyone in the group`
                : t`Everyone in the group, and visitors`,
          },
          { value: "staff", label: t`Staff only`, hint: t`Moderators, admins and the owner` },
        ]}
        testId="group-settings-channel-audience"
        onChange={setAudience}
      />
      {lockAudience && (
        <span className="text-caption text-muted-foreground -mt-2">
          {t`The default channel is always visible to all members.`}
        </span>
      )}
      <RadioPair
        label={t`Who can post`}
        value={postPolicy}
        options={[
          { value: "everyone", label: t`Everyone`, hint: t`Anyone who can see it can post` },
          {
            value: "staff",
            label: t`Staff only`,
            hint: t`Members can read but not post. Use it for announcements.`,
          },
        ]}
        testId="group-settings-channel-post"
        onChange={setPostPolicy}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" size="small" variant="outline" onClick={onClose}>
          {t`Cancel`}
        </Button>
        <Button
          type="button"
          size="small"
          variant="primary"
          loading={saving}
          disabled={name.trim() === ""}
          data-testid="group-settings-channel-submit"
          onClick={() => void submit()}
        >
          {channel === null ? t`Create channel` : t`Save`}
        </Button>
      </div>
    </div>
  );
}

function RadioPair<T extends string>({
  label,
  value,
  options,
  disabled = false,
  testId,
  onChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { value: T; label: string; hint: string }[];
  readonly disabled?: boolean;
  readonly testId: string;
  readonly onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-label font-medium">{label}</span>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-2">
        {options.map((option) => {
          const on = option.value === value;
          return (
            <Button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={on}
              aria-disabled={disabled}
              variant="outline"
              data-testid={`${testId}-${option.value}`}
              className={cn(
                "h-auto flex-col items-start gap-0.5 px-3 py-2 text-left whitespace-normal",
                on && "border-primary bg-primary/10 hover:bg-primary/10",
                disabled && !on && "opacity-50",
                disabled && "cursor-default",
              )}
              onClick={() => {
                if (!disabled) onChange(option.value);
              }}
            >
              <span className="text-label font-medium">{option.label}</span>
              <span className="text-caption text-muted-foreground font-normal">{option.hint}</span>
            </Button>
          );
        })}
      </div>
    </div>
  );
}
