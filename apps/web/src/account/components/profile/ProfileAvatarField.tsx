import { useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";
import { FieldLegend, FieldSet } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { submitToast } from "@sigla/uikit/ui/submit-toast";
import { useSetUserAvatarMutation, type UserAvatar } from "@sigla/users";
import { isSupersededUserSessionError, UserApiError } from "@sigla/users/shell";

import { AVATAR_ACCEPT, checkAvatarFile, prepareAvatarImage } from "./avatarImage";
import { PublicUserAvatar } from "./PublicUserAvatar";

/** 头像上传 / 移除：立即生效（独立于昵称的 Save），自带 loading 与失败反馈。 */
export function ProfileAvatarField({
  avatar,
  disabled,
}: {
  readonly avatar: UserAvatar;
  readonly disabled: boolean;
}) {
  const { t } = useLingui();
  const mutation = useSetUserAvatarMutation();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const locked = disabled || busy;

  const messageOf = (error: unknown): string | null => {
    if (isSupersededUserSessionError(error)) return null;
    if (error instanceof UserApiError) {
      if (error.serverCode === "PAYLOAD_TOO_LARGE") return t`Image must be 2 MB or smaller.`;
      if (error.serverCode === "UNSUPPORTED_IMAGE_TYPE") return t`Use a JPG, PNG or WebP image.`;
      if (error.kind === "rate-limited") return t`Too many requests. Try again later.`;
    }
    return t`Couldn’t update your photo. Try again.`;
  };

  async function change(prepare: () => Promise<Blob | null>, loading: string, done: string) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    await submitToast({
      loading,
      run: async () => mutation.mutateAsync(await prepare()),
      resolve: () => ({ tone: "success", message: done }),
      resolveError: messageOf,
    }).finally(() => setBusy(false));
  }

  function onFile(file: File | undefined) {
    if (!file) return;
    const issue = checkAvatarFile(file);
    if (issue === "type") return setProblem(t`Use a JPG, PNG or WebP image.`);
    if (issue === "size") return setProblem(t`Image must be 2 MB or smaller.`);
    void change(() => prepareAvatarImage(file), t`Uploading photo…`, t`Photo updated`);
  }

  return (
    <FieldSet>
      <FieldLegend>
        <Trans>Avatar</Trans>
      </FieldLegend>
      <div className="flex items-center gap-4">
        <PublicUserAvatar avatar={avatar} testId="profile-avatar-preview" className="size-18" />
        <div className="flex flex-col items-start gap-2">
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              size="small"
              data-testid="profile-avatar-upload"
              loading={busy}
              disabled={locked}
              onClick={() => input.current?.click()}
            >
              <Trans>Upload photo</Trans>
            </Button>
            {avatar.kind === "upload" && (
              <Button
                type="button"
                variant="ghost"
                size="small"
                data-testid="profile-avatar-remove"
                disabled={locked}
                onClick={() =>
                  void change(() => Promise.resolve(null), t`Removing photo…`, t`Photo removed`)
                }
              >
                <Trans>Remove</Trans>
              </Button>
            )}
          </div>
          <span className="text-muted-foreground text-caption">
            <Trans>JPG, PNG or WebP, up to 2 MB. Cropped to a circle.</Trans>
          </span>
        </div>
        <Input
          ref={input}
          type="file"
          className="hidden"
          accept={AVATAR_ACCEPT}
          data-testid="profile-avatar-input"
          onChange={(event) => {
            onFile(event.target.files?.[0]);
            // 允许重新选同一个文件。
            event.target.value = "";
          }}
        />
      </div>
      {problem && (
        <p role="alert" data-testid="profile-avatar-error" className="text-down text-caption">
          {problem}
        </p>
      )}
    </FieldSet>
  );
}
