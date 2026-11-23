import type {
  UserProfile,
  UserSessionErrorKind,
  UserSignedOutReason,
  UserSignOutNotice,
} from "@sigla/users";

import type { ProfileViewStatus } from "./profileScreenState";

/** 个人资料页的可渲染状态（= 会话快照 + 资料读 + 壳侧身份常识，不含 controller / token）。 */
export interface ProfileViewState {
  readonly status: ProfileViewStatus;
  readonly walletAddress: string | null;
  readonly profile: UserProfile | null;
  readonly stale: boolean;
  readonly refreshing: boolean;
  readonly signingOut: boolean;
  readonly signedOutReason: UserSignedOutReason;
  readonly signOutNotice: UserSignOutNotice;
  readonly error: UserSessionErrorKind | null;
  readonly loginAvailable: boolean;
}

export interface ProfileViewActions {
  readonly onLogin: () => void;
  readonly onRefresh: () => void;
  readonly onSignOut: () => void;
  readonly onSwitchAccount: () => void;
  /** 已设名用户的昵称 / 头像编辑（SIGLA-1633）。 */
  readonly onEditProfile: () => void;
  /** 已设名用户的独立改名（SIGLA-1632）。 */
  readonly onChangeUsername: () => void;
  /** 未设名用户的首次设名步骤（SIGLA-1632）。 */
  readonly onSetUpUsername: () => void;
}
