// `@sigla/users/shell`：两壳（apps/web / apps/mobile / apps/desktop）**非渲染代码**专用门（ADR-0323 §5 追加裁定）。
// 消费方：壳的 boot / platform 装配（会话 controller、按 origin 的 HTTP / WS 客户端、收藏同步）、事件回调与
// 命令式流程（配对 / 待签用例、作用域比对、错误类与分类器）、非 React 的壳侧纯函数模块。
// 约束：无 React / zustand / web 栈（`arch-headless-purity` 机检）；不含 Worker 实现（D1 repository、SIWE 服务端校验、
// 凭据哈希等只在 `/server`）。渲染期要的值走 `.` 门的 hook；只放壳确实在用的名字，零消费者不放。

// ── 公开资料规则（头像裁剪 / 上限 / 输入判定）──────────────────────────
export { publicUserProfileQueryOptions } from "./headless/hooks/publicUserQuery";
export { AVATAR_MAX_BYTES, checkUsernameInput, squareCrop } from "./domain/userRules";
export { profileDraftCheckOf, USER_PROFILE_LIMITS } from "./domain/profileInputChecks";

// ── 会话：controller、作用域判据、错误类与分类器 ─────────────────────────────
export { normalizeUserWalletAddress } from "./domain/userSession";
export {
  isUnauthorizedUserApiError,
  UserApiError,
  userApiErrorKindOf,
} from "./domain/userApiError";
export { isSupersededUserSessionError, UserSessionOperationError } from "./domain/userSessionError";
export { sessionAccessFailureOf, settleRejectedSession } from "./application/session/sessionAccess";
export { createUserSessionController } from "./application/session/userSessionController";
export {
  assertUserFlowScope,
  sameUserFlowScope,
  userFlowScopeKeyOf,
  userFlowScopeOf,
} from "./application/session/userFlowScope";
export {
  userProfileIdentityOf,
  userProfileQueryKey,
  userProfileQueryKeyMatchesWallet,
} from "./application/session/userProfileQuery";

// ── 按 origin 的用户 API 与公开资料链接 ─────────────────────────────────────
export { createUserApi } from "./infrastructure/http/userApi";
export {
  MAINNET_SITE_ORIGIN,
  publicUserIdFromProfileLink,
  publicUserProfileLink,
  TESTNET_SITE_ORIGIN,
  traderAddressFromProfileLink,
  traderProfileLink,
  traderProfileLinkFor,
} from "./infrastructure/links/publicUserProfileLink";

// ── 扫码配对 / 设备会话 / 手机待签（ADR-0207）──────────────────────────────
export { parsePairingLink } from "./domain/pairing/pairingLink";
export {
  AGENT_REMOVAL_ADDRESS,
  MAX_PHONE_SIGN_ACTIONS,
} from "./domain/sign-requests/phoneSignPayload";
export { signedExchangeBody } from "./domain/sign-requests/signedExchangeBody";
export { approvePhonePairing, DEVICE_AGENT_VALIDITY_MS } from "./application/pairing/phonePairing";
export { approvePhoneSignRequest } from "./application/sign-requests/phoneSignRequest";
export { computerDevicesOf, phoneSessionsOf } from "./domain/device-sessions/computerSessions";
export { revocationViewOf } from "./domain/device-sessions/revocationView";
export { phoneSignRequestKindFor } from "./domain/sign-requests/phoneSignRequestKind";
export { createComputerPairing } from "./application/pairing/computerPairing";
export {
  createPhoneSignRequester,
  PhoneSignRequestExpiredError,
} from "./application/sign-requests/phoneSignRequester";
export { createComputerSessionWatch } from "./application/device-sessions/computerSessionWatch";
export { createComputerApi } from "./infrastructure/http/computerApi";
export {
  watchComputerSessionSocket,
  watchPairingSocket,
  watchSignRequestSocket,
} from "./infrastructure/http/computerSockets";

// ── 用户收藏同步（SIGLA-1709，ADR-0205）───────────────────────────────────
export { createFavoriteSyncController } from "./application/favorites/favoriteSyncController";
export { favoriteIdentityOfSession } from "./application/favorites/favoriteMarketBinding";
export { favoriteCacheKey, favoriteIdentityKey } from "./application/favorites/favoriteSync.types";
export { decodeFavoriteCache, encodeFavoriteCache } from "./infrastructure/http/userDataWire";
export { toggleWatchedTrader } from "./application/favorites/watchedTraders";

// ── 交易员发现（ADR-0251）：行投影、短地址 / 头像回落 / 空态头像条 ─────────────
export {
  composeTraderStrip,
  shortTraderAddress,
  traderAvatarOf,
} from "./domain/traders/traderDiscovery";
export { traderRowOfRecommendation, traderRowOfSearch } from "./domain/traders/traderRow";
