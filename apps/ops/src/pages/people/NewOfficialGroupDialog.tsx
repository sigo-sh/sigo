/**
 * 建官方群弹窗（照 `web-ops-group-new` 稿，SIGLA-2346；ADR-0278 §2 §5 §6、ADR-0284 §5、ADR-0283 §7）：
 * 官方群 = origin user + owner Sigla 系统身份 + Official 标识，没有群键、模板与 Overrides（顶部只读写明）。
 * 字段：群名（≤ 40）、简介（可选，≤ 300）、图标（上传）、可见性（私密群只能经邀请链接进，可勾需要审批）、
 * 初始频道（默认频道恒在、不可删；另可加 members / staff 频道）。首批 moderator 不在这里，建完到群详情任命。
 * 保护词只提示不拦截（ADR-0284 §5：运营建的群不受限）。必填备注，记审计。
 */
import { useRef, useState } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";
import { toast } from "@sigla/uikit/ui/sonner";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { opsErrorCode, type OpsOfficialGroupInput } from "../../platform/opsApi";
import { avatarClassOf, initialsOf } from "../../platform/opsAvatar";
import { navigateOps, opsPaths } from "../../platform/opsRouter";
import { useCreateOfficialGroup } from "../../platform/useAutoGroupConfig";
import { useRequiredNote } from "../../platform/useRequiredNote";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsNoteField } from "../../shell/OpsNoteField";
import { PRESET, type ChannelDraft } from "./officialChannelPresets";
import { OfficialGroupChannels } from "./OfficialGroupChannels";

const NAME_MAX = 40;
const DESCRIPTION_MAX = 300;

const FACTS = [
  ["Origin", "User group"],
  ["Owner", "Sigla (system)"],
  ["Label", "Official"],
  ["Template", "None · own settings"],
] as const;

const length = (value: string) => [...value].length;

export function NewOfficialGroupDialog({ onClose }: { readonly onClose: () => void }) {
  const create = useCreateOfficialGroup();
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [approval, setApproval] = useState(true);
  const [icon, setIcon] = useState<File | null>(null);
  const [defaultName, setDefaultName] = useState("general");
  const [channels, setChannels] = useState<readonly ChannelDraft[]>([
    { id: 1, name: "announcements", preset: "announcements" },
    { id: 2, name: "staff", preset: "staff" },
  ]);
  const note = useRequiredNote();
  const fileInput = useRef<HTMLInputElement>(null);

  const nameLength = length(name.trim());
  const nameError =
    nameTouched && nameLength === 0
      ? "Add a name."
      : nameLength > NAME_MAX
        ? `Use ${String(NAME_MAX)} characters or fewer.`
        : null;
  const descriptionError =
    length(description.trim()) > DESCRIPTION_MAX
      ? `Use ${String(DESCRIPTION_MAX)} characters or fewer.`
      : null;
  const channelNames = [defaultName, ...channels.map((channel) => channel.name)].map((value) =>
    value.trim().replace(/^#/, "").toLowerCase(),
  );
  const channelError = channelNames.some((value) => value === "" || length(value) > 40)
    ? "Every channel needs a name of 1 to 40 characters."
    : new Set(channelNames).size !== channelNames.length
      ? "Channel names have to be different."
      : null;

  const submit = () => {
    setNameTouched(true);
    const reason = note.take();
    if (reason === null) return;
    if (
      nameLength === 0 ||
      nameError !== null ||
      descriptionError !== null ||
      channelError !== null
    )
      return;
    const group: OpsOfficialGroupInput = {
      name: name.trim(),
      description: description.trim() === "" ? null : description.trim(),
      visibility,
      approvalRequired: visibility === "private" && approval,
      defaultChannelName: defaultName.trim().replace(/^#/, ""),
      channels: channels.map((channel) => ({
        name: channel.name.trim().replace(/^#/, ""),
        audience: PRESET[channel.preset].audience,
        postPolicy: PRESET[channel.preset].postPolicy,
      })),
      reason,
    };
    create.mutate(
      { group, icon },
      {
        onSuccess: (created) => {
          onClose();
          toast.success(`${group.name} created.`, {
            action: {
              label: "Open",
              onClick: () => navigateOps(opsPaths.group(created.groupId)),
            },
          });
          if (created.iconFailed)
            toast.error("The icon didn’t upload. The group was created without it.");
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>New official group</DialogTitle>
          <DialogDescription className="text-body-lg">
            A community group run by Sigla, outside any market. Operators act as admins in it
            without being members.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="bg-fill-3 rounded-container flex flex-wrap gap-x-6 gap-y-1 px-3 py-2">
            {FACTS.map(([label, value]) => (
              <span key={label} className="text-caption flex gap-1.5">
                <span className="text-muted-foreground">{label}</span>
                <span className="font-medium">{value}</span>
              </span>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-6">
            <div className="flex flex-col gap-4">
              <Field data-invalid={nameError !== null}>
                <span className="flex items-center justify-between">
                  <FieldLabel htmlFor="ops-new-name">Name</FieldLabel>
                  <span
                    className={cn(
                      "text-caption font-mono",
                      nameLength > NAME_MAX ? "text-destructive" : "text-muted-foreground",
                    )}
                  >
                    {nameLength} / {NAME_MAX}
                  </span>
                </span>
                <Input
                  id="ops-new-name"
                  variant="inside"
                  value={name}
                  placeholder="e.g. Sigla Traders Lounge"
                  aria-invalid={nameError !== null || undefined}
                  destructive={nameError !== null}
                  onChange={(event) => {
                    setName(event.target.value);
                    setNameTouched(true);
                  }}
                />
                {nameError !== null && <FieldError>{nameError}</FieldError>}
                <FieldDescription>
                  Words like Sigla, Official or Support are reserved for groups operators create.
                </FieldDescription>
              </Field>
              <Field data-invalid={descriptionError !== null}>
                <span className="flex items-center justify-between">
                  <FieldLabel htmlFor="ops-new-desc">
                    Description{" "}
                    <span className="text-muted-foreground font-normal">· optional</span>
                  </FieldLabel>
                  <span
                    className={cn(
                      "text-caption font-mono",
                      descriptionError !== null ? "text-destructive" : "text-muted-foreground",
                    )}
                  >
                    {length(description)} / {DESCRIPTION_MAX}
                  </span>
                </span>
                <Textarea
                  id="ops-new-desc"
                  rows={2}
                  value={description}
                  placeholder="What the group is for"
                  onChange={(event) => setDescription(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel id="ops-new-icon">Icon</FieldLabel>
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "text-label text-on-fill rounded-control flex size-10 shrink-0 items-center justify-center overflow-hidden font-semibold",
                      avatarClassOf(name.trim() === "" ? "official" : name),
                    )}
                  >
                    {icon === null ? (
                      initialsOf(name.trim() === "" ? "?" : name)
                    ) : (
                      <OpsIcon name="image" size={18} />
                    )}
                  </span>
                  <span className="text-caption text-muted-foreground min-w-0 flex-1 truncate">
                    {icon === null ? "Initials until you upload an image." : icon.name}
                  </span>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(event) => setIcon(event.target.files?.[0] ?? null)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="small"
                    onClick={() => fileInput.current?.click()}
                  >
                    Upload…
                  </Button>
                </div>
              </Field>
              <Field>
                <FieldLabel id="ops-new-visibility">Visibility</FieldLabel>
                <SegmentedToggleGroup
                  type="single"
                  value={visibility}
                  onValueChange={(value) => {
                    if (value === "public" || value === "private") setVisibility(value);
                  }}
                  aria-labelledby="ops-new-visibility"
                  className="w-fit"
                >
                  <SegmentedToggleGroupItem value="public">Public</SegmentedToggleGroupItem>
                  <SegmentedToggleGroupItem value="private">Private</SegmentedToggleGroupItem>
                </SegmentedToggleGroup>
                <FieldDescription>
                  {visibility === "private"
                    ? "Hidden from discovery and search. People join only through invite links."
                    : "Anyone can find, read and join it. It shows in the Official section of the group directory."}
                </FieldDescription>
                {visibility === "private" && (
                  <label className="text-label flex items-center gap-2">
                    <Checkbox
                      checked={approval}
                      onCheckedChange={(value) => setApproval(value === true)}
                      aria-label="Require approval"
                    />
                    Invite links need an admin’s approval
                  </label>
                )}
              </Field>
            </div>
            <OfficialGroupChannels
              defaultName={defaultName}
              onDefaultName={setDefaultName}
              channels={channels}
              onChannels={setChannels}
              error={channelError}
            />
          </div>
          <OpsNoteField
            id="ops-new-note"
            note={note}
            placeholder="Why? This goes into the audit."
            missingText="Add a note before you create the group."
            error={create.isError ? opsErrorCode(create.error) : null}
          />
        </div>
        <DialogFooter className="items-center">
          <span className="text-caption text-muted-foreground mr-auto max-w-[420px]">
            It goes live with the Official label as soon as you create it, logged under your name.
            Appoint moderators afterwards in the group’s Moderators tab.
          </span>
          <Button type="button" variant="outline" size="small" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="small"
            loading={create.isPending}
            onClick={submit}
          >
            Create group
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
