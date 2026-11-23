// 昵称 / 头像编辑的纯规则（SIGLA-1633）：输入原文 → 校验细分原因 / 提交补丁 / 脏判定。
// 规则源在 `@sigla/users` 领域层（1–40 Unicode code points、NFC、无首尾空白、控制字符拒绝；简介上限），
// 判定由 `profileDraftCheckOf` 返回（见 `useProfileEditDraft`），这里只做「草稿 ↔ 提交值」的边界换算
// 与违规枚举 → UI 原因的映射，不复制一条判断：
//   · 仅空白 = 清空（null），与「清空以 null 表达未设置」对齐；
//   · NFC 在提交时才归一（键入期归一会在 iOS 上把光标挪走）；
//   · 头像不在本流程里改（上传 UI 见 SIGLA-1963）；简介 trim 后空 = 清空，按 code point 计长；
//   · 「交易表现显示在主页」开关（ADR-0247）与草稿同口径：与基线不同才进补丁。
import type { DisplayNameViolation, ProfileUpdate, UserAvatar } from "@sigla/users";

/** 编辑页需要的最小本人资料（`UserProfile` 结构上满足；username 必填 = 已过设名步骤）。 */
export interface ProfileEditSubject {
  readonly username: string;
  readonly displayName: string | null;
  /** 只读：预览用，本流程不改头像。 */
  readonly avatar: UserAvatar;
  /** 只读：本人钱包地址，未上传头像时预览回落 Blockie（与抽屉同一形象）。 */
  readonly walletAddress: string;
  readonly bio: string | null;
  /** 公开交易表现开关（地址与交易表现同进同退，ADR-0247）。 */
  readonly showTradingStats: boolean;
  /** 可被发现开关（ADR-0251）：关闭后不出现在搜索与推荐，链接与关注进入不受影响。 */
  readonly discoverable: boolean;
}

/**
 * 保存后可采用的字段：本流程不会改 username，故只收资料字段；
 * 服务端返回的 `UserProfile` 结构上满足（可直接作为 `onSave` 的返回值）。
 */
export type ProfileEditSaved = Pick<
  ProfileEditSubject,
  "displayName" | "bio" | "showTradingStats" | "discoverable"
>;

export interface ProfileEditDraft {
  /** 昵称输入框原文（未 trim、未归一；展示与保存各走一次换算）。 */
  readonly displayName: string;
  /** 简介输入框原文（提交时才 trim）。 */
  readonly bio: string;
  readonly showTradingStats: boolean;
  readonly discoverable: boolean;
}

/**
 * 可展示给用户的校验原因（文案归 UI 的 i18n，纯规则只出枚举）。
 * 空白已归成 `null`（清空）、提交前已归一 NFC，故 domain 的 EMPTY / NOT_NFC 到不了这里；
 * 真遇到也只按非法字符兜底，不另设死文案。
 */
export type ProfileEditIssue = "tooLong" | "surroundingWhitespace" | "invalidCharacters";

export function draftFromSubject(subject: ProfileEditSaved): ProfileEditDraft {
  return {
    displayName: subject.displayName ?? "",
    bio: subject.bio ?? "",
    showTradingStats: subject.showTradingStats,
    discoverable: subject.discoverable,
  };
}

/** 输入原文 → 提交值：仅空白视同清空（null）；有值才归一 NFC。 */
export function displayNameValueOf(input: string): string | null {
  return input.trim().length === 0 ? null : input.normalize("NFC");
}

/** 昵称违规枚举（`profileDraftCheckOf().displayNameViolation`）→ 可展示原因；`null` = 合法或清空。 */
export function profileEditIssueOf(
  violation: DisplayNameViolation | null,
): ProfileEditIssue | null {
  switch (violation) {
    case null:
      return null;
    case "TOO_LONG":
      return "tooLong";
    case "SURROUNDING_WHITESPACE":
      return "surroundingWhitespace";
    case "INVALID_CHARACTER":
      return "invalidCharacters";
    // 归一 / 清空之后不可达（domain 仍对后端守住这两条）；防御性归到非法字符。
    case "EMPTY":
    case "NOT_NFC":
      return "invalidCharacters";
  }
}

/** 简介输入原文 → 提交值：trim 后空 = 清空（null）。 */
export function bioValueOf(input: string): string | null {
  const trimmed = input.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * 只装「本次主动变更」的字段（省略 = 不改；displayName:null = 清空）：
 * - 昵称 / 简介按提交值比较（空白 / NFC 差异不算改动）；开关按布尔比较；
 * 返回 `null` 表示没有可提交的改动。
 */
export function buildProfileUpdate(
  subject: ProfileEditSaved,
  draft: ProfileEditDraft,
): ProfileUpdate | null {
  const update: {
    displayName?: string | null;
    bio?: string | null;
    showTradingStats?: boolean;
    discoverable?: boolean;
  } = {};
  const displayName = displayNameValueOf(draft.displayName);
  if (displayName !== subject.displayName) update.displayName = displayName;
  const bio = bioValueOf(draft.bio);
  if (bio !== subject.bio) update.bio = bio;
  if (draft.showTradingStats !== subject.showTradingStats) {
    update.showTradingStats = draft.showTradingStats;
  }
  if (draft.discoverable !== subject.discoverable) {
    update.discoverable = draft.discoverable;
  }
  return Object.keys(update).length === 0 ? null : update;
}
