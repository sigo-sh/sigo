// @sigla/users — 非金融用户身份、公开资料与用户会话（ADR-0189）。
//
// 出口纪律（ADR-0049 / ADR-0323 §5）：本 `.` 门只放类型、`use*` hook、`*Provider` 与壳装配
// （`create*Runtime` / `*RuntimeSlot` / `bind*`）。服务端用例 / D1 / SIWE 验签走 `/server` 门（只给 Worker 壳与其它
// context）；两壳的非渲染代码（会话 controller、HTTP / WS 客户端、配对与待签用例、错误类、作用域判据）走 `/shell` 门；
// 测试摆设走 `/testing` 门。
// React 只准出现在 `headless/`。

// ── domain 类型 ───────────────────────────────────────────────────────────────
export type {
  FollowDirection,
  FollowItem,
  FollowPage,
  ProfileUpdate,
  PublicUser,
  PublicUserProfile,
  TraderRecommendationRow,
  TraderSearchRow,
  TraderSearchUser,
  UserLoginChallenge,
  UserBlock,
  UserFollowing,
  UserAvatar,
  UserProfile,
  UserSessionResult,
  UsernameAvailability,
} from "./domain/user.types";
// 两壳共用的公开资料输入判定：用户名 / 昵称 / 简介的校验与上限是纯函数，经 `/shell` 取；展示格式归各壳。
export type { AvatarChoice, DisplayNameViolation, UsernameInputCheck } from "./domain/userRules";
export type { ProfileDraftCheck, UserProfileLimits } from "./domain/profileInputChecks";
export type {
  UserSessionRecord,
  UserSessionRestoreOutcome,
  UserSessionTarget,
} from "./domain/userSession";
export type { UserApiErrorKind, UserApiServerCode } from "./domain/userApiError";
export type { UserSessionOperationErrorCode } from "./domain/userSessionError";

// ── application：会话生命周期 ────────────────────────────────────────────────
export type {
  RejectedUserSessionOutcome,
  SessionAccessFailure,
} from "./application/session/sessionAccess";
export type {
  ClearedUserSessionIdentity,
  UserSessionController,
  UserSessionControllerDeps,
  UserSessionErrorKind,
  UserProfileCheck,
  UserSessionSnapshot,
  UserSessionStatus,
  UserSignedOutReason,
  UserSignOutNotice,
} from "./application/session/userSessionController";
export type { UserSessionDependencies } from "./application/session/userSession";
export type {
  UserApi,
  PublicUserApi,
  UserApiProvider,
  UserLoginSigner,
  UserSessionStore,
  UserSessionVerifier,
} from "./application/ports";

// ── 扫码配对 / 设备会话 / 手机待签请求（ADR-0207，手机侧）──────────────────
export type { PairingLinkParse } from "./domain/pairing/pairingLink";
export type { PairingReplace, PairingScan } from "./domain/pairing/pairingScan.types";
export type { ChainAgent } from "./domain/device-sessions/agentCapacity";
export type { DeviceSession } from "./domain/device-sessions/deviceSession";
export type {
  ComputerDevice,
  ComputerDeviceState,
} from "./domain/device-sessions/computerSessions";
export type {
  RelayedRemoval,
  RevocationView,
  RevocationViewInput,
} from "./domain/device-sessions/revocationView";
export type {
  SignatureRsv,
  SignRequestKind,
  SignRequestStatus,
} from "./domain/sign-requests/signRequest";
export type { PhoneSignRequest } from "./domain/sign-requests/phoneSignRequest.types";
export type {
  BotDelegationGrant,
  HlUserSignedTypedData,
  PhoneSignActionSummary,
  PhoneSignPayloadDecode,
} from "./domain/sign-requests/phoneSignPayload";
export type { SignedExchangeBody } from "./domain/sign-requests/signedExchangeBody";
export type {
  PairingActionStep,
  PairingReadiness,
  PhonePairingDeps,
  PhonePairingResult,
  PreparedPairingAction,
} from "./application/pairing/phonePairing";
export type { PhoneSignRequestDeps } from "./application/sign-requests/phoneSignRequest";

// ── 电脑侧（Web / 桌面）扫码登录与配对手机签名器（ADR-0207）──────────────────
export type {
  InitiatedSignRequest,
  IssuedPairing,
  PairingWebFrame,
  PairingWebStatus,
  RedeemedPairing,
} from "./domain/pairing/computerPairing.types";
export type { PhoneSignKindTypedData } from "./domain/sign-requests/phoneSignRequestKind";
export type {
  ComputerPairing,
  ComputerPairingDeps,
  ComputerPairingSnapshot,
  PairingSocketListener,
} from "./application/pairing/computerPairing";
export type {
  PhoneSignComputer,
  PhoneSignPending,
  PhoneSignRequester,
  PhoneSignRequesterDeps,
  PhoneSignStatus,
  SignRequestStatusFrame,
} from "./application/sign-requests/phoneSignRequester";
export type {
  ComputerSessionWatch,
  ComputerSessionWatchDeps,
  SessionChannelListener,
} from "./application/device-sessions/computerSessionWatch";
export type { ComputerApi } from "./infrastructure/http/computerApi";

// ── infrastructure：按 origin 的用户 API ─────────────────────────────────────
export type { UserApiClientOptions } from "./infrastructure/http/userApi";

// ── headless：壳注入与 hooks ─────────────────────────────────────────────────
export {
  useCheckUsernameAvailability,
  useSetUserAvatarMutation,
  useSetUsernameMutation,
  useUpdateUserProfileMutation,
  useUserFlowScope,
  useUserFlowScopeKey,
  useUserProfile,
  useUserProfileIdentity,
  useUserSession,
  useUserSessionActions,
  useUserWalletScope,
  type UserFlowScope,
  type UserProfileIdentity,
  type UserProfileRead,
  type UserSessionActions,
  type UserWalletScope,
} from "./headless/hooks/useUserSession";
// 本人资料内存缓存的生命周期：壳在常驻组件里调用（退出 / 失效 / 移除钱包时精确清该身份）。
export { useUserProfileCacheSync } from "./headless/providers/useUserProfileCacheSync";
export { useUserFollowing } from "./headless/hooks/useUserFollowing";
export { useUserBlock } from "./headless/hooks/useUserBlock";
export { useOwnFollowing, usePublicUserFollows } from "./headless/hooks/usePublicUserFollows";
export { UserRuntimeProvider } from "./headless/providers/UserRuntimeProvider";
export {
  createUserRuntime,
  type UserRuntime,
  type UserRuntimeDeps,
} from "./headless/providers/userRuntime";
export { userRuntimeSlot, useUserRuntime } from "./headless/providers/userRuntimeSlot";
export {
  usePublicUserByAddress,
  usePublicUserCache,
  usePublicUserProfile,
  type PublicUserCache,
  type PublicUserSource,
} from "./headless/hooks/publicUserQuery";
export {
  useTraderSearch,
  type TraderSearch,
  type TraderSearchSource,
} from "./headless/hooks/traderSearchQuery";
export {
  useTraderRecommendations,
  type TraderRecommendations,
} from "./headless/hooks/traderRecommendationsQuery";
export {
  bindFavoriteMarkets,
  type FavoriteIdentitySource,
  type FavoriteKeySetStore,
  type FavoriteMarketBinding,
  type FavoriteMarketStore,
} from "./application/favorites/favoriteMarketBinding";
export type {
  FavoriteCache,
  FavoriteIdentity,
  FavoriteSyncApi,
  FavoriteSyncController,
  FavoriteSyncSnapshot,
  FavoriteSyncStorage,
} from "./application/favorites/favoriteSync.types";
export type {
  FavoriteChange,
  FavoriteMarketType,
  FavoriteNetwork,
  FavoritePage,
  FavoriteResult,
  UserFavorite,
} from "./domain/favorites/favorites.types";
// 交易员发现（ADR-0251）：短地址 / 默认头像 / 空态头像条 / 分享链接是纯函数，经 `/shell` 取（最近看过的纯数据形状与
// 合并语义在 `@sigla/unified-search`）。
export type { TraderStripEntry } from "./domain/traders/traderDiscovery";
export type { TraderRow } from "./domain/traders/traderRow";
export {
  watchedTradersFavoriteMarketEntry,
  bindWatchedTradersStorage,
  useIsWatchedTrader,
  useWatchedTraders,
  type WatchedTradersFavoriteMarketEntry,
} from "./headless/stores/watchedTraders";
export type {
  LoginDevice,
  LoginDevicePage,
  LoginInstallation,
} from "./domain/devices/loginDevice.types";
export type { UserDataApi } from "./infrastructure/http/userApi";
