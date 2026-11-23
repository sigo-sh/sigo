// 昵称 / 头像编辑的草稿状态机（SIGLA-1633）。
//
// 基线 = 最近一次「服务端已确认」的资料：初始由容器传入，保存成功后换成回调返回值。
// 因此「未确认成功不伪装已保存」：只有 resolve 才动基线；reject 保留全部输入。
//
// 身份契约（无 token）：
//   · `identityScope` = 父级维护的钱包 + 会话版本（非 token，不含凭据）；变化即新身份。组件边界按它
//     重挂草稿（见 `ProfileEditScreen`），旧草稿不进入新 subject。
//   · `isIdentityCurrent` = 当前身份仍有效；false 时禁发起新保存、放弃确认层关闭、普通返回放行。
//   · 在途保存在结算时同时校验「仍挂载 + 发起 scope 未变 + 身份仍有效」：旧身份的成功 / 失败一律丢弃，
//     不调 onSaved、不写回输入、不显示失败提示（A→B→A 由父级换 scope 保证，不靠 boolean 回真）。
// 保存期间锁定草稿（Field / 头像 picker 只读，setter 底层也拒绝），失败保留发起时输入。
import { useLayoutEffect, useRef, useState } from "react";

import type { ProfileUpdate } from "@sigla/users";
import { profileDraftCheckOf } from "@sigla/users/shell";

import {
  isProfileSaveError,
  type ProfileSaveFailureKind,
} from "../../../../../platform/users/profileSave";
import {
  buildProfileUpdate,
  displayNameValueOf,
  draftFromSubject,
  profileEditIssueOf,
  type ProfileEditDraft,
  type ProfileEditIssue,
  type ProfileEditSaved,
  type ProfileEditSubject,
} from "./profileEditRules";

export interface ProfileEditController {
  readonly draft: ProfileEditDraft;
  /** 当前昵称的校验原因（`null` = 可保存，空输入也合法 = 清空）。 */
  readonly issue: ProfileEditIssue | null;
  /** 简介的校验原因（`null` = 可保存）。 */
  readonly bioIssue: "tooLong" | null;
  /** 与已确认基线有差异（含非法输入）；返回时据此提示放弃 / 继续编辑。 */
  readonly isDirty: boolean;
  readonly canSave: boolean;
  readonly saving: boolean;
  /** 保存期间草稿只读：Field 与 setter 同时收口。 */
  readonly editable: boolean;
  /** 上一次保存的结果：`null` = 没有提示。输入全部保留，用户可重试。 */
  readonly saveProblem: ProfileSaveProblem | null;
  readonly setDisplayName: (value: string) => void;
  readonly setBio: (value: string) => void;
  readonly setShowTradingStats: (value: boolean) => void;
  readonly setDiscoverable: (value: boolean) => void;
  readonly save: () => Promise<void>;
}

export interface ProfileSaveProblem {
  readonly kind: ProfileSaveFailureKind;
  readonly retryAfterSeconds?: number;
}

export interface ProfileEditCallbacks {
  /** 真实保存：只在服务端确认成功后 resolve，返回保存后的昵称（新基线）。 */
  readonly onSave: (update: ProfileUpdate) => Promise<ProfileEditSaved>;
  /** 保存成功后回调（容器可据此返回资料页）；收到的是服务端返回的资料。 */
  readonly onSaved?: (saved: ProfileEditSaved) => void;
  /** 钱包 + 会话版本（非 token）；变化即新身份，组件边界据此重挂草稿。 */
  readonly identityScope: string;
  /** 当前身份仍有效；false = 父级已撤销身份（正在强制离开）。 */
  readonly isIdentityCurrent: boolean;
}

/** 在途请求结算时是否仍归本屏 / 本身份所有。 */
function ownsResult(
  mountedRef: { current: boolean },
  scopeRef: { current: string },
  identityCurrentRef: { current: boolean },
  validityEpochRef: { current: number },
  started: { readonly scope: string; readonly validityEpoch: number },
): boolean {
  return (
    mountedRef.current &&
    scopeRef.current === started.scope &&
    identityCurrentRef.current &&
    validityEpochRef.current === started.validityEpoch
  );
}

export function useProfileEditDraft(
  subject: ProfileEditSubject,
  { onSave, onSaved, identityScope, isIdentityCurrent }: ProfileEditCallbacks,
): ProfileEditController {
  const [baseline, setBaseline] = useState<ProfileEditSaved>({
    displayName: subject.displayName,
    bio: subject.bio,
    showTradingStats: subject.showTradingStats,
    discoverable: subject.discoverable,
  });
  const [draft, setDraft] = useState(() => draftFromSubject(subject));
  const [saving, setSaving] = useState(false);
  const [saveProblem, setSaveProblem] = useState<ProfileSaveProblem | null>(null);

  // 同步的 in-flight 门：同一 tick 连点两次 save 只会发一次请求（不能只靠 saving 的异步提交）。
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const scopeRef = useRef(identityScope);
  const identityCurrentRef = useRef(isIdentityCurrent);
  // 身份失效后再有效（哪怕 scope 字符串相同）也是一次新的会话：旧请求的 epoch 对不上即丢弃。
  const validityEpochRef = useRef(0);
  const wasIdentityCurrentRef = useRef(isIdentityCurrent);

  // 身份信号要在 commit 期同步（useLayoutEffect），不能用 passive effect：否则父级在同一 handler
  // 里置 false 后立刻导航时存在 commit→passive 窗口，旧 promise 可能先结算。
  useLayoutEffect(() => {
    if (isIdentityCurrent && !wasIdentityCurrentRef.current) validityEpochRef.current += 1;
    wasIdentityCurrentRef.current = isIdentityCurrent;
    scopeRef.current = identityScope;
    identityCurrentRef.current = isIdentityCurrent;
  }, [identityScope, isIdentityCurrent]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 昵称传提交值（纯空白 = 清空、NFC 已归一），简介传原文：判定归 users 领域（ADR-0009）。
  const draftCheck = profileDraftCheckOf({
    displayName: displayNameValueOf(draft.displayName),
    bio: draft.bio,
  });
  const issue = profileEditIssueOf(draftCheck.displayNameViolation);
  const bioIssue = draftCheck.bioTooLong ? "tooLong" : null;
  const pending = buildProfileUpdate(baseline, draft);
  const isDirty = pending !== null;
  const canSave = isDirty && issue === null && bioIssue === null && !saving && isIdentityCurrent;
  const editable = !saving;

  const setDisplayName = (value: string) => {
    if (inFlightRef.current) return;
    setDraft((current) => ({ ...current, displayName: value }));
    setSaveProblem(null);
  };

  const setBio = (value: string) => {
    if (inFlightRef.current) return;
    setDraft((current) => ({ ...current, bio: value }));
    setSaveProblem(null);
  };

  const setShowTradingStats = (value: boolean) => {
    if (inFlightRef.current) return;
    setDraft((current) => ({ ...current, showTradingStats: value }));
    setSaveProblem(null);
  };

  const setDiscoverable = (value: boolean) => {
    if (inFlightRef.current) return;
    setDraft((current) => ({ ...current, discoverable: value }));
    setSaveProblem(null);
  };

  const save = async () => {
    if (inFlightRef.current || !canSave) return;
    const update = buildProfileUpdate(baseline, draft);
    if (update === null) return;
    const started = { scope: scopeRef.current, validityEpoch: validityEpochRef.current };
    inFlightRef.current = true;
    setSaving(true);
    setSaveProblem(null);
    try {
      const saved = await onSave(update);
      if (!ownsResult(mountedRef, scopeRef, identityCurrentRef, validityEpochRef, started)) {
        return;
      }
      setBaseline(saved);
      setDraft(draftFromSubject(saved));
      onSaved?.(saved);
    } catch (error) {
      if (!ownsResult(mountedRef, scopeRef, identityCurrentRef, validityEpochRef, started)) {
        return;
      }
      setSaveProblem(
        isProfileSaveError(error)
          ? {
              kind: error.kind,
              ...(error.retryAfterSeconds === undefined
                ? {}
                : { retryAfterSeconds: error.retryAfterSeconds }),
            }
          : { kind: "failed" },
      );
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };

  return {
    draft,
    issue,
    bioIssue,
    isDirty,
    canSave,
    saving,
    editable,
    saveProblem,
    setDisplayName,
    setBio,
    setShowTradingStats,
    setDiscoverable,
    save,
  };
}
