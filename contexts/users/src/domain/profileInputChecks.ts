// 两壳共用的公开资料输入判定（ADR-0323 §5 / ADR-0009）：用户名、昵称 / 简介的校验与上限都由 domain 定
// （与服务端同一实现），本文件收草稿、返回已算好的判定（经 `/shell` 给壳）；壳不复制常量 / 正则，只做文案与计数样式。
import {
  BIO_MAX_LENGTH,
  bioDraftTooLong,
  bioDraftValue,
  displayNameViolation,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  type DisplayNameViolation,
} from "./userRules";

/** 资料输入框的长度上下限（领域不变量，两壳的 `maxLength` / 提示文案用）。 */
export interface UserProfileLimits {
  readonly usernameMinLength: number;
  readonly usernameMaxLength: number;
  readonly bioMaxLength: number;
}

export const USER_PROFILE_LIMITS: UserProfileLimits = {
  usernameMinLength: USERNAME_MIN_LENGTH,
  usernameMaxLength: USERNAME_MAX_LENGTH,
  bioMaxLength: BIO_MAX_LENGTH,
};

export interface ProfileDraftCheck {
  /** 昵称提交值的违规原因；`null` = 合法或清空。 */
  readonly displayNameViolation: DisplayNameViolation | null;
  /** 简介提交值：trim 后空 = 清空（null）。 */
  readonly bio: string | null;
  /** 简介草稿超长（trim 后按 code point 计），编辑器据此拦提交。 */
  readonly bioTooLong: boolean;
}

/**
 * 资料编辑草稿的判定。`displayName` 传**提交值**（壳已把纯空白换成 null、归一过 NFC），`bio` 传输入框原文。
 */
export function profileDraftCheckOf(draft: {
  readonly displayName: string | null;
  readonly bio: string;
}): ProfileDraftCheck {
  return {
    displayNameViolation:
      draft.displayName === null ? null : displayNameViolation(draft.displayName),
    bio: bioDraftValue(draft.bio),
    bioTooLong: bioDraftTooLong(draft.bio),
  };
}
