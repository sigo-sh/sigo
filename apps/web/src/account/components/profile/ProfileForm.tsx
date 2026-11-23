import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { Switch } from "@sigla/uikit/ui/switch";
import { Textarea } from "@sigla/uikit/ui/textarea";
import { useUpdateUserProfileMutation, type ProfileUpdate, type UserProfile } from "@sigla/users";
import { profileDraftCheckOf, USER_PROFILE_LIMITS } from "@sigla/users/shell";

import { ProfileAvatarField } from "./ProfileAvatarField";
import { ProfileWriteNotice } from "./ProfileWriteNotice";
import { useProfileWrite } from "./useProfileWrite";

export function ProfileForm({
  profile,
  onSaved,
}: {
  readonly profile: UserProfile;
  readonly onSaved: (profile: UserProfile) => void;
}) {
  const { t } = useLingui();
  // 本地名沿用 `BIO_MAX_LENGTH`：它是下方 <Trans> 的占位符名，改名会换掉 msgid。
  const { bioMaxLength: BIO_MAX_LENGTH } = USER_PROFILE_LIMITS;
  // 草稿只捕获进入时的资料；父级按身份 scope 重挂，后台刷新不能覆盖用户正在编辑的输入。
  const [displayName, setDisplayName] = useState(() => profile.displayName ?? "");
  const name = displayName.trim().length === 0 ? null : displayName.normalize("NFC");
  const [bio, setBio] = useState(() => profile.bio ?? "");
  const [discoverable, setDiscoverable] = useState(profile.discoverable);
  const [showTradingStats, setShowTradingStats] = useState(profile.showTradingStats);
  const draftCheck = profileDraftCheckOf({ displayName: name, bio });
  const invalid = draftCheck.displayNameViolation !== null;
  const bioInvalid = draftCheck.bioTooLong;
  const mutation = useUpdateUserProfileMutation();
  const write = useProfileWrite<ProfileUpdate>({
    save: (input) => mutation.mutateAsync(input),
    // 只核对本次提交的字段；补丁里的简介已是提交值（trim 后空串即服务端存的 null）。
    matches: (saved, input) =>
      (input.displayName === undefined || saved.displayName === input.displayName) &&
      (input.bio === undefined || saved.bio === input.bio) &&
      (input.discoverable === undefined || saved.discoverable === input.discoverable) &&
      (input.showTradingStats === undefined || saved.showTradingStats === input.showTradingStats),
    onSaved,
  });
  const bioValue = draftCheck.bio;
  // 只把与基线不同的字段放进补丁
  const update: ProfileUpdate = {
    ...(name !== profile.displayName ? { displayName: name } : {}),
    ...(bioValue !== profile.bio ? { bio: bioValue } : {}),
    ...(discoverable !== profile.discoverable ? { discoverable } : {}),
    ...(showTradingStats !== profile.showTradingStats ? { showTradingStats } : {}),
  };
  const changed = Object.keys(update).length > 0;
  const blocked = invalid || bioInvalid || !changed || write.uncertain;
  return (
    <form
      data-testid="profile-edit-form"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (blocked) return;
        void write.submit(update);
      }}
    >
      <FieldGroup>
        <Field data-invalid={invalid}>
          <FieldLabel htmlFor="profile-display-name">
            <Trans>Display Name</Trans>
          </FieldLabel>
          <Input
            id="profile-display-name"
            data-testid="profile-display-name"
            value={displayName}
            disabled={write.pending || write.uncertain}
            aria-invalid={invalid}
            aria-describedby={invalid ? "profile-display-name-error" : undefined}
            onChange={(event) => setDisplayName(event.target.value)}
          />
          {invalid && (
            <FieldError id="profile-display-name-error">
              <Trans>
                Use up to 40 characters with no surrounding spaces or control characters.
              </Trans>
            </FieldError>
          )}
        </Field>
        <Field data-invalid={bioInvalid}>
          <FieldLabel htmlFor="profile-bio">
            <Trans>Bio</Trans>
          </FieldLabel>
          <Textarea
            id="profile-bio"
            data-testid="profile-bio"
            value={bio}
            disabled={write.pending || write.uncertain}
            aria-invalid={bioInvalid}
            aria-describedby={bioInvalid ? "profile-bio-error" : undefined}
            placeholder={t`Tell people what you trade.`}
            onChange={(event) => setBio(event.target.value)}
          />
          {bioInvalid && (
            <FieldError id="profile-bio-error">
              <Trans>Use {BIO_MAX_LENGTH} characters or fewer.</Trans>
            </FieldError>
          )}
        </Field>
        <ProfileAvatarField avatar={profile.avatar} disabled={write.pending || write.uncertain} />
        <div className="flex flex-col gap-2" data-testid="profile-privacy-group">
          <span className="text-label text-muted-foreground font-semibold">
            <Trans context="privacy-section">Privacy</Trans>
          </span>
          <div className="bg-fill rounded-container flex items-center gap-3 px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-body font-medium">
                <Trans>Let people find me</Trans>
              </span>
              <span className="text-label text-muted-foreground">
                <Trans>
                  When off, you won’t appear in search or recommendations. Anyone with a link to
                  your profile, or who follows you, can still see it.
                </Trans>
              </span>
            </div>
            <Switch
              data-testid="profile-discoverable"
              checked={discoverable}
              disabled={write.pending || write.uncertain}
              aria-label={t`Let people find me`}
              onCheckedChange={setDiscoverable}
            />
          </div>
          <div className="bg-fill rounded-container flex items-center gap-3 px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-body font-medium">
                <Trans>Show trading stats on profile</Trans>
              </span>
              <span className="text-label text-muted-foreground">
                <Trans>
                  Your wallet address is shown with them, so people can link this username to your
                  wallet. Once seen, it can’t be taken back.
                </Trans>
              </span>
            </div>
            <Switch
              data-testid="profile-show-stats"
              checked={showTradingStats}
              disabled={write.pending || write.uncertain}
              aria-label={t`Show trading stats on profile`}
              onCheckedChange={setShowTradingStats}
            />
          </div>
        </div>
        <Button
          type="submit"
          data-testid="profile-edit-save"
          loading={write.pending}
          disabled={blocked}
        >
          <Trans>Save Profile</Trans>
        </Button>
      </FieldGroup>
      <ProfileWriteNotice {...write} onCheck={write.check} onRetry={write.retry} />
    </form>
  );
}
