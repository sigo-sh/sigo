// 群设置 · Profile 可编辑态与分派（照 `web-group-settings` 稿 profile / `-official` 稿）：
//  * 只读：成员 / moderator，以及全部自动群（Run by Sigla + 群规）；
//  * 可编辑：自建群 admin / owner（图标 / 名称 / 简介 ≤ 300 / 公开 ↔ 私密 + 需要审批）；私密转公开先过确认框；
//  * owner：转让（去 Members 用 ⋯ 菜单选人）/ 解散（输入群名确认）。
import { useRef, useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";

import type {
  GroupActionError,
  GroupAdmin,
  GroupListAvatarView,
  GroupSettingsAbilities,
  GroupView,
  GroupVisibility,
} from "@sigla/social";
import { GROUP_DESCRIPTION_MAX_LENGTH } from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { Input } from "@sigla/uikit/ui/input";
import { toast } from "@sigla/uikit/ui/sonner";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { SidebarGroupAvatar } from "@/layout/sidebar/SidebarGroupAvatar";

import { DM_IMAGE_ACCEPT } from "../../dmImage";
import { prepareGroupIcon } from "./groupIcon";
import { GroupSettingsConfirm } from "./GroupSettingsConfirm";
import { ProfileReadOnly } from "./ProfileReadOnly";

export function ProfileSection({
  group,
  ability,
  avatar,
  admin,
  ownerId,
  pendingRequests,
  onTransfer,
  onDissolved,
}: {
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly avatar: GroupListAvatarView;
  readonly admin: GroupAdmin;
  readonly ownerId: string | null;
  readonly pendingRequests: number;
  /** 去 Members 分区选新 owner。 */
  readonly onTransfer: () => void;
  readonly onDissolved: () => void;
}) {
  return ability.canEdit ? (
    <ProfileEditor
      group={group}
      ability={ability}
      avatar={avatar}
      admin={admin}
      pendingRequests={pendingRequests}
      onTransfer={onTransfer}
      onDissolved={onDissolved}
    />
  ) : (
    <ProfileReadOnly group={group} ability={ability} avatar={avatar} ownerId={ownerId} />
  );
}

function ProfileEditor({
  group,
  ability,
  avatar,
  admin,
  pendingRequests,
  onTransfer,
  onDissolved,
}: {
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly avatar: GroupListAvatarView;
  readonly admin: GroupAdmin;
  readonly pendingRequests: number;
  readonly onTransfer: () => void;
  readonly onDissolved: () => void;
}) {
  const { t, i18n } = useLingui();
  const initialApproval = group.approvalRequired === true;
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? "");
  const [visibility, setVisibility] = useState<GroupVisibility>(group.visibility);
  const [approval, setApproval] = useState(initialApproval);
  const [nameError, setNameError] = useState<"protected" | "invalid" | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<"make-public" | "dissolve" | null>(null);
  const [typedName, setTypedName] = useState("");
  const [dissolving, setDissolving] = useState(false);
  const [iconBusy, setIconBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const nameChanged = name.trim() !== group.name;
  const descriptionChanged = description.trim() !== (group.description ?? "");
  const visibilityChanged = visibility !== group.visibility;
  const approvalChanged = visibility === "private" && approval !== initialApproval;
  const dirty = nameChanged || descriptionChanged || visibilityChanged || approvalChanged;
  const visibilityNote =
    visibility === "public"
      ? visibilityChanged
        ? t`Switching to public lists the group in Discover and lets anyone read and join. Pending join requests are approved and all invite links stop working.`
        : t`Anyone can find, read and join this group.`
      : visibilityChanged
        ? t`Switching to private removes the group from Discover. Visitors can no longer read it; members stay.`
        : t`Only people with an invite link can join. The group isn’t listed in Discover.`;

  const reset = () => {
    setName(group.name);
    setDescription(group.description ?? "");
    setVisibility(group.visibility);
    setApproval(initialApproval);
    setNameError(null);
  };
  const failed = (error: GroupActionError | null): boolean => {
    if (error === null) return false;
    if (error === "PROTECTED_GROUP_NAME") setNameError("protected");
    else if (error === "INVALID_GROUP_NAME") setNameError("invalid");
    else if (error === "INVALID_DESCRIPTION")
      toast.error(t`Descriptions can be up to 300 characters.`);
    else if (error === "FORBIDDEN") toast.error(t`Only admins can do that.`);
    else toast.error(t`Couldn’t save the change. Try again.`);
    return true;
  };
  const save = async () => {
    setSaving(true);
    try {
      if (nameChanged && failed(await admin.rename(name.trim()))) return;
      if (descriptionChanged || visibilityChanged || approvalChanged) {
        const error = await admin.updateProfile({
          ...(descriptionChanged ? { description: description.trim() || null } : {}),
          ...(visibilityChanged ? { visibility } : {}),
          ...(visibility === "private" && (approvalChanged || visibilityChanged)
            ? { approvalRequired: approval }
            : {}),
        });
        if (failed(error)) return;
      }
      toast.success(t`Group profile updated.`);
    } finally {
      setSaving(false);
    }
  };
  const uploadIcon = async (file: File) => {
    setIconBusy(true);
    try {
      const prepared = await prepareGroupIcon(file).catch(() => null);
      if (prepared === null) {
        toast.error(t`That image couldn’t be used. Try a JPG, PNG or WebP.`);
        return;
      }
      if (prepared === "too-small") {
        toast.error(t`Use a square image at least 256 × 256.`);
        return;
      }
      const error = await admin.uploadIcon(prepared);
      if (error === null) toast.success(t`Group icon updated.`);
      else toast.error(t`Couldn’t upload the icon. Try again.`);
    } finally {
      setIconBusy(false);
    }
  };
  const dissolve = async () => {
    setDissolving(true);
    const error = await admin.dissolve();
    setDissolving(false);
    if (error !== null) {
      toast.error(t`Couldn’t dissolve the group. Try again.`);
      return;
    }
    setConfirm(null);
    toast.success(t`Group dissolved.`);
    onDissolved();
  };

  return (
    <div className="flex flex-col gap-5" data-testid="group-settings-profile">
      <div className="flex items-center gap-3.5">
        <SidebarGroupAvatar view={avatar} size={56} />
        <div className="flex flex-col gap-1.5">
          <div className="flex gap-2">
            <Button
              type="button"
              size="small"
              variant="outline"
              loading={iconBusy}
              data-testid="group-settings-icon-upload"
              onClick={() => fileInput.current?.click()}
            >
              {t`Upload icon`}
            </Button>
            {group.iconUrl ? (
              <Button
                type="button"
                size="small"
                variant="ghost"
                disabled={iconBusy}
                onClick={() =>
                  void admin.removeIcon().then((error) => {
                    if (error !== null) toast.error(t`Couldn’t remove the icon. Try again.`);
                  })
                }
              >
                {t`Remove`}
              </Button>
            ) : null}
          </div>
          <span className="text-caption text-muted-foreground">
            {t`Square image, at least 256 × 256. Everyone who can see the group sees it.`}
          </span>
          {/* eslint-disable-next-line no-restricted-syntax -- 隐藏的文件选择器：uikit 无 file 原语，按钮代点（同私信图片） */}
          <input
            ref={fileInput}
            type="file"
            accept={DM_IMAGE_ACCEPT}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void uploadIcon(file);
            }}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="group-name" className="text-label font-medium">
          {t`Group name`}
        </label>
        <Input
          id="group-name"
          value={name}
          aria-invalid={nameError !== null}
          data-testid="group-settings-name"
          onChange={(event) => {
            setName(event.target.value);
            setNameError(null);
          }}
        />
        {nameError === null ? (
          <span className="text-caption text-muted-foreground">{t`1–40 visible characters.`}</span>
        ) : (
          <span role="alert" className="text-caption text-destructive">
            {nameError === "protected"
              ? t`This name isn’t available. Group names can’t include protected words such as “Sigla”, “official” or “admin”.`
              : t`Use 1–40 visible characters.`}
          </span>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="group-description" className="text-label font-medium">
          {t`Description`}
        </label>
        <Textarea
          id="group-description"
          rows={3}
          value={description}
          maxLength={GROUP_DESCRIPTION_MAX_LENGTH}
          placeholder={t`What is this group about?`}
          data-testid="group-settings-description"
          onChange={(event) => setDescription(event.target.value)}
        />
        <span className="text-caption text-muted-foreground flex justify-between gap-3">
          <span>{t`Shown at the top of the group and on invite pages.`}</span>
          <span className="tabular-nums">
            {[...description].length} / {GROUP_DESCRIPTION_MAX_LENGTH}
          </span>
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-label font-medium">{t`Visibility`}</span>
        <div role="radiogroup" aria-label={t`Visibility`} className="grid grid-cols-2 gap-2">
          <VisibilityOption
            on={visibility === "public"}
            label={t`Public`}
            hint={t`Anyone can join`}
            testId="group-settings-visibility-public"
            onPick={() => {
              if (visibility === "public") return;
              if (group.visibility === "private") setConfirm("make-public");
              else setVisibility("public");
            }}
          />
          <VisibilityOption
            on={visibility === "private"}
            label={t`Private`}
            hint={t`Invite link only`}
            testId="group-settings-visibility-private"
            onPick={() => setVisibility("private")}
          />
        </div>
        {visibility === "private" && (
          <label className="mt-1 flex items-start gap-2">
            <Checkbox
              checked={approval}
              className="mt-0.5"
              aria-label={t`Require approval`}
              data-testid="group-approval-toggle"
              onCheckedChange={(checked) => setApproval(checked === true)}
            />
            <span className="text-label">
              {t`Require approval`}
              <span className="text-caption text-muted-foreground block">
                {t`People who use the link ask to join; a moderator approves.`}
              </span>
            </span>
          </label>
        )}
        <span className="text-caption text-muted-foreground">{visibilityNote}</span>
      </div>

      <div className="flex justify-end gap-2">
        <Button type="button" size="small" variant="outline" disabled={!dirty} onClick={reset}>
          {t`Cancel`}
        </Button>
        <Button
          type="button"
          size="small"
          variant="primary"
          disabled={!dirty || name.trim() === ""}
          loading={saving}
          data-testid="group-settings-profile-save"
          onClick={() => void save()}
        >
          {t`Save changes`}
        </Button>
      </div>

      {ability.isOwner && (
        <div className="border-hair flex flex-col gap-2 border-t pt-2">
          <span className="text-label font-medium">{t`Ownership`}</span>
          <div className="border-hair rounded-container divide-hair flex flex-col divide-y border">
            <div className="flex items-center gap-3 px-3.5 py-3">
              <span className="flex flex-1 flex-col gap-0.5">
                <span className="text-body font-medium">{t`Transfer ownership`}</span>
                <span className="text-label text-muted-foreground">
                  {t`Make another member the owner. You become an admin.`}
                </span>
              </span>
              <Button
                type="button"
                size="small"
                variant="outline"
                data-testid="group-settings-transfer"
                onClick={onTransfer}
              >
                {t`Transfer…`}
              </Button>
            </div>
            <div className="flex items-center gap-3 px-3.5 py-3">
              <span className="flex flex-1 flex-col gap-0.5">
                <span className="text-body text-destructive font-medium">{t`Dissolve group`}</span>
                <span className="text-label text-muted-foreground">
                  {t`The group becomes read-only and leaves Discover. Members can read it for 30 days, then it’s deleted.`}
                </span>
              </span>
              <Button
                type="button"
                size="small"
                variant="destructive"
                data-testid="group-settings-dissolve"
                onClick={() => {
                  setTypedName("");
                  setConfirm("dissolve");
                }}
              >
                {t`Dissolve…`}
              </Button>
            </div>
          </div>
        </div>
      )}

      <GroupSettingsConfirm
        open={confirm === "make-public"}
        testId="group-settings-make-public"
        title={i18n._(msg({ message: `Make ${ph({ name: group.name })} public?` }))}
        body={
          pendingRequests > 0 ? (
            <Plural
              value={pendingRequests}
              one="Anyone can find, read and join it. The # pending join request will be approved, and all invite links will stop working."
              other="Anyone can find, read and join it. The # pending join requests will be approved, and all invite links will stop working."
            />
          ) : (
            <Trans>Anyone can find, read and join it. All invite links will stop working.</Trans>
          )
        }
        confirmLabel={t`Make public`}
        variant="primary"
        onOpenChange={(next) => !next && setConfirm(null)}
        onConfirm={() => {
          setVisibility("public");
          setConfirm(null);
        }}
      />
      <GroupSettingsConfirm
        open={confirm === "dissolve"}
        testId="group-settings-dissolve-dialog"
        title={i18n._(msg({ message: `Dissolve ${ph({ name: group.name })}?` }))}
        body={t`The group becomes read-only and is removed from Discover and search. Members can read the history for 30 days. After that, the group and its messages are deleted. This can’t be undone.`}
        confirmLabel={t`Dissolve group`}
        variant="destructive"
        pending={dissolving}
        disabled={typedName.trim() !== group.name}
        onOpenChange={(next) => !next && setConfirm(null)}
        onConfirm={() => void dissolve()}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="dissolve-name" className="text-label font-medium">
            {i18n._(msg({ message: `Type ${ph({ name: group.name })} to confirm` }))}
          </label>
          <Input
            id="dissolve-name"
            value={typedName}
            autoComplete="off"
            data-testid="group-settings-dissolve-name"
            onChange={(event) => setTypedName(event.target.value)}
          />
        </div>
      </GroupSettingsConfirm>
    </div>
  );
}

function VisibilityOption({
  on,
  label,
  hint,
  testId,
  onPick,
}: {
  readonly on: boolean;
  readonly label: string;
  readonly hint: string;
  readonly testId: string;
  readonly onPick: () => void;
}) {
  return (
    <Button
      type="button"
      role="radio"
      aria-checked={on}
      variant="outline"
      data-testid={testId}
      className={cn(
        "h-auto flex-col items-start gap-0.5 px-3 py-2 text-left whitespace-normal",
        on && "border-primary bg-primary/10 hover:bg-primary/10",
      )}
      onClick={onPick}
    >
      <span className="text-label font-medium">{label}</span>
      <span className="text-caption text-muted-foreground font-normal">{hint}</span>
    </Button>
  );
}
