import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { UserSessionErrorKind } from "@sigla/users";

/**
 * 普通失效后的重新登录提示；`explicit` / `null` 不提示。闲置过期 / 判定被盗走入口提示行
 * （`SessionSignedOutNotice`，SIGLA-2066）。
 */
export const SIGNED_OUT_REASON_COPY: Record<"invalid", MessageDescriptor> = {
  invalid: msg`Your profile session is no longer valid. Sign in again to continue.`,
};

/** 会话错误的用户可读文案（按「用户能做什么」分档，不泄露传输层细节）。 */
export const PROFILE_ERROR_COPY: Record<UserSessionErrorKind | "unknown", MessageDescriptor> = {
  network: msg`Couldn’t reach Sigla. Check your connection and try again.`,
  "rate-limited": msg`Too many requests. Wait a moment and try again.`,
  server: msg`Sigla is temporarily unavailable. Try again later.`,
  unavailable: msg`Sigla is temporarily unavailable. Try again later.`,
  storage: msg`Couldn’t access this device’s secure storage. Try again.`,
  signer: msg`Wallet signing didn’t complete. Try again when you’re ready.`,
  "identity-mismatch": msg`The session didn’t match this wallet, so it was cleared. Sign in again.`,
  malformed: msg`Sigla returned an unexpected response. Try again later.`,
  validation: msg`Something went wrong. Try again.`,
  "not-found": msg`Something went wrong. Try again.`,
  unauthorized: msg`Something went wrong. Try again.`,
  unknown: msg`Something went wrong. Try again.`,
};
