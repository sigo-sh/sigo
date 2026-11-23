import { useEffect, useRef, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";

import { submitToast } from "@sigla/uikit/ui/submit-toast";
import {
  usePublicUserCache,
  useUserFlowScope,
  useUserRuntime,
  useUserSession,
  useUserSessionActions,
  type UserProfile,
} from "@sigla/users";
import {
  assertUserFlowScope,
  isSupersededUserSessionError,
  UserApiError,
  userProfileIdentityOf,
  userProfileQueryKey,
  UserSessionOperationError,
} from "@sigla/users/shell";

type WriteState<T> =
  | { readonly status: "idle" }
  | { readonly status: "saving" | "checking" | "unconfirmed"; readonly input: T }
  | { readonly status: "error"; readonly error: unknown };

/** 写结果不确定时只核对或重试同一输入；离开和身份变化均作废迟到回包。 */
export function useProfileWrite<T>({
  save,
  matches,
  onSaved,
}: {
  readonly save: (input: T) => Promise<UserProfile>;
  readonly matches: (profile: UserProfile, input: T) => boolean;
  readonly onSaved: (profile: UserProfile) => void;
}) {
  const { t } = useLingui();
  const { session } = useUserRuntime();
  const snapshot = useUserSession();
  const scope = useUserFlowScope();
  const actions = useUserSessionActions();
  const client = useQueryClient();
  const publicUsers = usePublicUserCache();
  const [state, setState] = useState<WriteState<T>>({ status: "idle" });
  const active = useRef(true);
  const busy = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const requireCurrent = () => {
    assertUserFlowScope(session, scope);
    if (!active.current) throw new UserSessionOperationError("superseded");
  };
  const messageOf = (error: unknown): string | null => {
    if (isSupersededUserSessionError(error)) return null;
    if (error instanceof UserApiError) {
      if (error.serverCode === "USERNAME_UNAVAILABLE") return t`This username is unavailable.`;
      if (error.serverCode === "USERNAME_COOLDOWN")
        return t`You can change your username once every 14 days. Refresh to check when it is available.`;
      if (error.kind === "rate-limited") return t`Too many requests. Try again later.`;
      if (error.kind === "validation") return t`Check your profile details and try again.`;
    }
    return t`Couldn’t confirm this change. Check the saved profile before retrying.`;
  };
  async function submit(input: T) {
    if (busy.current) return;
    requireCurrent();
    busy.current = true;
    setState({ status: "saving", input });
    await submitToast({
      loading: t`Saving profile…`,
      run: async () => {
        try {
          const profile = await save(input);
          requireCurrent();
          setState({ status: "idle" });
          onSaved(profile);
          return profile;
        } catch (error) {
          requireCurrent();
          const definite =
            error instanceof UserApiError && ["validation", "rate-limited"].includes(error.kind);
          setState(definite ? { status: "error", error } : { status: "unconfirmed", input });
          throw error;
        }
      },
      resolve: () => ({ tone: "success", message: t`Profile saved` }),
      resolveError: messageOf,
    });
    busy.current = false;
  }
  async function check() {
    if (state.status !== "unconfirmed" || busy.current) return;
    requireCurrent();
    busy.current = true;
    const input = state.input;
    setState({ status: "checking", input });
    try {
      const profile = await actions.readCurrentProfile();
      requireCurrent();
      const identity = userProfileIdentityOf(snapshot);
      if (identity) client.setQueryData(userProfileQueryKey(identity), profile);
      if (matches(profile, input)) {
        if (identity) void publicUsers.invalidateOrigin(identity.apiOrigin);
        setState({ status: "idle" });
        onSaved(profile);
      } else setState({ status: "unconfirmed", input });
    } catch {
      try {
        requireCurrent();
        setState({ status: "unconfirmed", input });
      } catch {
        /* 旧身份不写 UI。 */
      }
    } finally {
      busy.current = false;
    }
  }
  return {
    state,
    pending: state.status === "saving" || state.status === "checking",
    uncertain: state.status === "unconfirmed" || state.status === "checking",
    error: state.status === "error" ? messageOf(state.error) : null,
    submit,
    check,
    retry: () => (state.status === "unconfirmed" ? submit(state.input) : Promise.resolve()),
  };
}
