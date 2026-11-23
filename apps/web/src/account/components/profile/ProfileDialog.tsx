import { useState } from "react";
import { Trans } from "@lingui/react/macro";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { useUserFlowScopeKey, type UserProfile } from "@sigla/users";

import { ProfileForm } from "./ProfileForm";
import { UsernameForm } from "./UsernameForm";

export function ProfileDialog({
  profile,
  mode,
  onClose,
}: {
  readonly profile: UserProfile;
  readonly mode: "profile" | "username";
  readonly onClose: () => void;
}) {
  const scopeKey = useUserFlowScopeKey();
  // 标题按打开时的状态定：保存首个用户名后 profile 即刷新，标题不能在弹窗关闭前翻面。
  const [named] = useState(() => profile.username !== null && profile.username !== undefined);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent data-testid="profile-edit-dialog">
        <DialogHeader>
          <DialogTitle>
            {mode === "profile" ? (
              <Trans>Edit Profile</Trans>
            ) : named ? (
              <Trans>Change Username</Trans>
            ) : (
              <Trans>Set Up Username</Trans>
            )}
          </DialogTitle>
          <DialogDescription>
            <Trans>Your display name, username and avatar are public.</Trans>
          </DialogDescription>
        </DialogHeader>
        {mode === "profile" ? (
          <ProfileForm key={scopeKey} profile={profile} onSaved={onClose} />
        ) : (
          <UsernameForm key={scopeKey} profile={profile} onSaved={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}
