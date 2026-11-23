import { useState } from "react";
import { Trans } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import {
  useCheckUsernameAvailability,
  useSetUsernameMutation,
  type UserProfile,
} from "@sigla/users";
import { checkUsernameInput } from "@sigla/users/shell";

import { ProfileWriteNotice } from "./ProfileWriteNotice";
import { useProfileWrite } from "./useProfileWrite";

export function UsernameForm({
  profile,
  onSaved,
}: {
  readonly profile: UserProfile;
  readonly onSaved: (profile: UserProfile) => void;
}) {
  const [draft, setDraft] = useState(profile.username ?? "");
  const checked = checkUsernameInput(draft);
  const mutation = useSetUsernameMutation();
  const availability = useCheckUsernameAvailability();
  const write = useProfileWrite<string>({
    save: (input) => mutation.mutateAsync(input),
    matches: (saved, input) => saved.username === input,
    onSaved,
  });
  const unchanged = checked.ok && checked.username === profile.username;
  const currentAvailability =
    checked.ok && availability.data?.username === checked.username && !availability.isPending;
  const unavailable = currentAvailability && availability.data?.available === false;
  const invalid = draft.length > 0 && !checked.ok;
  return (
    <form
      data-testid="username-form"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (checked.ok && !unchanged && !unavailable && !write.uncertain)
          void write.submit(checked.username);
      }}
    >
      <FieldGroup>
        <Field
          data-invalid={invalid || unavailable}
          data-disabled={write.pending || write.uncertain}
        >
          <FieldLabel htmlFor="profile-username">
            <Trans>Username</Trans>
          </FieldLabel>
          <Input
            id="profile-username"
            data-testid="profile-username-input"
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            value={draft}
            disabled={write.pending || write.uncertain}
            aria-invalid={invalid || unavailable}
            aria-describedby="profile-username-help"
            onChange={(event) => {
              setDraft(event.target.value);
              availability.reset();
            }}
          />
          <FieldDescription id="profile-username-help">
            <Trans>
              Use 3–20 letters or numbers. You can change your username once every 14 days; your
              previous name stays reserved for 30 days.
            </Trans>
          </FieldDescription>
          {invalid && (
            <FieldError>
              <Trans>Use 3–20 letters or numbers.</Trans>
            </FieldError>
          )}
          {unavailable && (
            <FieldError data-testid="username-unavailable">
              <Trans>This username is unavailable.</Trans>
            </FieldError>
          )}
          {currentAvailability && availability.data?.available && (
            <p role="status" data-testid="username-available">
              <Trans>Available now. Your username is only reserved after saving.</Trans>
            </p>
          )}
          {availability.isError && (
            <p role="alert">
              <Trans>Couldn’t check availability. Try again.</Trans>
            </p>
          )}
        </Field>
        <Button
          type="button"
          variant="outline"
          data-testid="profile-username-check"
          disabled={!checked.ok || unchanged || write.pending || write.uncertain}
          loading={availability.isPending}
          onClick={() => {
            if (checked.ok) availability.mutate(checked.username);
          }}
        >
          <Trans>Check Availability</Trans>
        </Button>
        {profile.usernameChangeAvailableAt && (
          <p className="text-muted-foreground text-body-lg" data-testid="username-cooldown">
            <Trans>Next username change: {profile.usernameChangeAvailableAt}</Trans>
          </p>
        )}
        <Button
          type="submit"
          data-testid="profile-username-save"
          loading={write.pending}
          disabled={!checked.ok || unchanged || unavailable || write.uncertain}
        >
          <Trans>Save Username</Trans>
        </Button>
      </FieldGroup>
      <ProfileWriteNotice {...write} onCheck={write.check} onRetry={write.retry} />
    </form>
  );
}
