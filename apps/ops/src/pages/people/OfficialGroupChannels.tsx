/** 建官方群弹窗的初始频道编辑（SIGLA-2346）：默认频道恒在、不可删；另可加 members / staff 频道（ADR-0278 §6）。 */
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

import { OpsIcon } from "../../shell/OpsIcon";
import { PRESET, type ChannelDraft, type ChannelPreset } from "./officialChannelPresets";

export function OfficialGroupChannels({
  defaultName,
  onDefaultName,
  channels,
  onChannels,
  error,
}: {
  readonly defaultName: string;
  readonly onDefaultName: (name: string) => void;
  readonly channels: readonly ChannelDraft[];
  readonly onChannels: (channels: readonly ChannelDraft[]) => void;
  readonly error: string | null;
}) {
  const setChannels = onChannels;
  const setDefaultName = onDefaultName;
  const channelError = error;
  return (
    <Field data-invalid={channelError !== null}>
      <span className="flex items-center justify-between">
        <FieldLabel>Channels</FieldLabel>
        <Button
          type="button"
          variant="ghost"
          size="small"
          onClick={() =>
            setChannels([...channels, { id: Date.now(), name: "", preset: "members" }])
          }
        >
          Add channel
        </Button>
      </span>
      <div
        role="table"
        aria-label="Channels"
        className="rounded-container overflow-hidden shadow-[inset_0_0_0_1px_var(--color-hair)]"
      >
        <div
          role="row"
          className="flex items-center gap-2 px-3 py-2 shadow-[inset_0_-1px_0_var(--color-hair)]"
        >
          <span role="cell" className="flex min-w-0 flex-1 flex-col gap-1">
            <Input
              variant="inside"
              size="sm"
              aria-label="Default channel name"
              value={defaultName}
              onChange={(event) => setDefaultName(event.target.value)}
            />
            <span className="text-caption text-muted-foreground">Default · everyone can post</span>
          </span>
          <span
            role="cell"
            className="text-caption bg-fill-2 text-muted-foreground rounded-full px-2 py-px"
          >
            Members
          </span>
          <span role="cell" className="w-7" />
        </div>
        {channels.map((channel) => (
          <div
            key={channel.id}
            role="row"
            className="flex items-center gap-2 px-3 py-2 shadow-[inset_0_-1px_0_var(--color-hair)]"
          >
            <span role="cell" className="flex min-w-0 flex-1 flex-col gap-1">
              <Input
                variant="inside"
                size="sm"
                aria-label="Channel name"
                placeholder="channel name"
                value={channel.name}
                onChange={(event) =>
                  setChannels(
                    channels.map((entry) =>
                      entry.id === channel.id ? { ...entry, name: event.target.value } : entry,
                    ),
                  )
                }
              />
              <Select
                value={channel.preset}
                onValueChange={(value) =>
                  setChannels(
                    channels.map((entry) =>
                      entry.id === channel.id
                        ? { ...entry, preset: value as ChannelPreset }
                        : entry,
                    ),
                  )
                }
              >
                <SelectTrigger
                  variant="filled"
                  size="sm"
                  aria-label={`Who can see and post in #${channel.name}`}
                  className="w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(PRESET) as ChannelPreset[]).map((preset) => (
                    <SelectItem key={preset} value={preset}>
                      {PRESET[preset].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </span>
            <span
              role="cell"
              className="text-caption bg-fill-2 text-muted-foreground rounded-full px-2 py-px"
            >
              {PRESET[channel.preset].tag}
            </span>
            <span role="cell">
              <Button
                type="button"
                variant="ghost"
                size="small"
                iconOnly
                aria-label={`Remove #${channel.name}`}
                onClick={() => setChannels(channels.filter((entry) => entry.id !== channel.id))}
              >
                <OpsIcon name="x" size={14} strokeWidth={2} />
              </Button>
            </span>
          </div>
        ))}
      </div>
      {channelError !== null && <FieldError>{channelError}</FieldError>}
      <FieldDescription>
        The default channel can’t be removed. Staff channels are for moderators and operators only.
      </FieldDescription>
    </Field>
  );
}
