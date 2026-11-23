// `@sigla/users/server`：Worker 壳（apps/server / apps/bot / apps/strategy）与其它 context 专用门（服务端用例、D1、
// SIWE 验签、凭据处理）。两壳（web / mobile / desktop）的生产代码不得经本门取值，非渲染代码走 `/shell`。
export {
  createLoginChallenge,
  createUserSession,
  authenticateUser,
  refreshUserSession,
  revokeCurrentSession,
  verifySession,
} from "./application/auth/userAuth";
export {
  getUserProfile,
  updateUserProfile,
  setUsername,
  usernameAvailability,
  getUserByUsername,
  getPublicUserProfile,
  getUserByWalletAddress,
  getTraderSearchUserByAddress,
  searchUsersByName,
  findIndiscoverableAddresses,
  findTraderAddressLookup,
} from "./application/profile/userProfiles";
export type {
  TraderAddressLookup,
  TraderSearchCandidate,
} from "./application/profile/userProfiles";
export {
  findFollowListUsers,
  requireBlockTarget,
  requireFollowListOwner,
  requireFollowParticipants,
} from "./application/follows/followParticipants";
export { findPublicUserCards } from "./application/profile/publicUserCards";
export type {
  AvatarStore,
  TraderLeaderboardReader,
  UserDependencies,
  UserSessionVerifier,
} from "./application/ports";
export type {
  AvatarKind,
  UserAvatar,
  PublicUserCard,
  UserBadge,
  UserProfile,
  SessionEntitlement,
  TraderLeaderboardEntry,
  TraderLeaderboardMetric,
  TraderLeaderboardQuery,
  TraderLeaderboardWindow,
  TraderRecommendationRow,
  TraderSearchRow,
  TraderSearchUser,
  VerifiedSession,
} from "./domain/user.types";
export { UserError } from "./domain/userError";
export { isProtectedIdentityName, PROTECTED_IDENTITY_WORDS } from "./domain/protectedNames";
export { AVATAR_CHOICES, AVATAR_MAX_BYTES } from "./domain/userRules";
export { removeUserAvatar, uploadUserAvatar } from "./application/profile/userAvatar";
export { createD1UserRepository } from "./infrastructure/d1/d1UserRepository";
export type { FollowCountSource, FollowCounts } from "./domain/userRepository";
export { maintainUserData } from "./infrastructure/d1/userMaintenance";
export { createSiweWalletProof } from "./infrastructure/auth/siweWalletProof";
export { hashUserSecret, userCredentials } from "./infrastructure/auth/userCredentials";
export { createD1FavoritesRepository } from "./infrastructure/d1/favorites/favoriteRepository";
export { syncUserFavorites } from "./application/favorites/userFavorites";
export type {
  FavoriteChange,
  FavoriteNetwork,
  FavoritePage,
  FavoriteResult,
  UserFavorite,
} from "./domain/favorites/favorites.types";
export { isValidFavoriteKey } from "./domain/favorites/favorites.types";
export { createD1LoginDeviceRepository } from "./infrastructure/d1/devices/loginDeviceRepository";
export type { LoginDevice, LoginInstallation } from "./domain/devices/loginDevice.types";
export { createSessionReferences } from "./infrastructure/d1/devices/sessionReferences";
export { createInstallationLoginReader } from "./infrastructure/d1/devices/installationLogin";
export { createD1DeviceSessionRepository } from "./infrastructure/d1/sessions/deviceSessionRepository";
export { createUserActivityReader } from "./infrastructure/d1/sessions/userActivity";
export {
  SESSION_ENDED_CLOSE_CODE,
  SESSION_ENDED_FRAME_TYPE,
} from "./domain/device-sessions/deviceSession";
export {
  DEVICE_AGENT_NAME_PATTERN,
  isComputerClient,
} from "./domain/device-sessions/deviceSession";
export {
  HL_NAMED_AGENT_FLOOR,
  computerAgentCapacity,
  type ChainAgent,
} from "./domain/device-sessions/agentCapacity";
export type {
  ComputerClient,
  DeviceSession,
  DeviceSessionRepository,
} from "./domain/device-sessions/deviceSession";
export {
  ComputerLimitError,
  authorizePairedComputer,
  issuePairedComputerSession,
  pairingReplacement,
  type PairingDependencies,
} from "./application/pairing/pairedComputer";
export {
  PAIRING_TTL_MS,
  applyPairingEvent,
  isPairingTerminal,
  openPairing,
  pairingWebView,
} from "./domain/pairing/pairing";
export {
  generateWebSecret,
  isPairingIdOf,
  pairingIdFromWebSecret,
} from "./domain/pairing/pairingCredentials";
export type {
  PairingAgent,
  PairingClient,
  PairingDevice,
  PairingErrorCode,
  PairingEvent,
  PairingGrant,
  PairingResult,
  PairingScanView,
  PairingState,
} from "./domain/pairing/pairing";
export {
  SIGN_REQUEST_KINDS,
  SIGN_REQUEST_TTL_MS,
  applySignRequestEvent,
  canOpenSignRequest,
  initiatorSameNetwork,
  isSignRequestPending,
  openSignRequest,
} from "./domain/sign-requests/signRequest";
export { MAX_PHONE_SIGN_ACTIONS } from "./domain/sign-requests/phoneSignPayload";
export type {
  JsonObject,
  JsonValue,
  SessionClient,
  SignRequest,
  SignRequestEvent,
  SignRequestActor,
  SignRequestErrorCode,
  SignRequestKind,
  SignRequestResult,
  SignatureRsv,
} from "./domain/sign-requests/signRequest";
export { deviceLabelFromUserAgent } from "./domain/device-sessions/deviceLabel";
export {
  renewComputerSession,
  type ComputerRenewalActor,
} from "./application/sign-requests/computerRenewal";
export {
  addOperator,
  bindOperatorAccount,
  changeOperator,
  listOperatorCards,
  listOperators,
  recordOpsAccess,
  recordOpsAudit,
  resolveOperatorByEmail,
  resolvePersonaOperator,
  searchOpsAccessLog,
  searchOpsAudit,
  unbindOperatorAccount,
  type OperatorDirectoryDependencies,
  type OperatorResolution,
  type OpsAuditInput,
} from "./application/operators/operatorDirectory";
export {
  normalizeOperatorEmail,
  OPERATOR_ROLES,
  OPERATOR_STATUSES,
  OperatorError,
  operatorRoleAtLeast,
  requireOperatorRole,
  type NewOperator,
  type Operator,
  type OperatorActor,
  type OperatorChange,
  type OperatorDirectoryCard,
  type OperatorDirectoryRepository,
  type OperatorErrorCode,
  type OperatorPersonaResult,
  type OperatorRole,
  type OperatorStatus,
  type OperatorVia,
  type OpsAccessEntry,
  type OpsAccessResourceKind,
  type OpsAuditEntry,
  type OpsLogPage,
  type OpsLogQuery,
} from "./domain/operators/operator";
export { createD1OperatorDirectory } from "./infrastructure/d1/operators/operatorRepository";
export { createD1OpsAuthRepository } from "./infrastructure/d1/operators/opsAuthRepository";
export {
  OPS_CHALLENGE_MAX_ATTEMPTS,
  OPS_CHALLENGE_TTL_MS,
  OPS_OTP_MAX_ATTEMPTS,
  OPS_OTP_RESEND_INTERVAL_MS,
  OPS_OTP_START_PER_IP_LIMIT,
  OPS_OTP_START_WINDOW_MS,
  OPS_OTP_TTL_MS,
  OPS_RECOVERY_CODE_COUNT,
  OPS_SESSION_COOKIE,
  OPS_SESSION_TTL_MS,
  type OpsAuthRepository,
  type OpsChallengeRecord,
  type OpsCredentialRecord,
  type OpsOtpRecord,
  type OpsSessionRecord,
  type OpsSessionResolution,
  type OpsSessionView,
} from "./domain/operators/opsAuth";
export type { MailSender, OpsMail } from "./domain/operators/mailSender";
export {
  decodeOpsCredentialKey,
  decryptOpsSecret,
  encryptOpsSecret,
  generateOpsRecoveryCode,
  generateOpsTotpSecret,
  normalizeOpsRecoveryCode,
  randomOpsOtpCode,
  verifyOpsTotpCode,
} from "./domain/operators/opsCredentials";
export { createResendMailSender } from "./infrastructure/resend/mailSender";
export { createConsoleMailSender } from "./infrastructure/console/mailSender";
export {
  consumeOpsOtpStartQuota,
  startOpsOtp,
  verifyOpsOtp,
  type StartOpsOtpResult,
  type VerifyOpsOtpResult,
} from "./application/operators/auth/otpLogin";
export {
  completeOpsRecoveryLogin,
  completeOpsTotpLogin,
  resetOperatorTotp,
  type OpsLoginResult,
} from "./application/operators/auth/totpLogin";
export {
  confirmOpsTotpEnrollment,
  startOpsTotpEnrollment,
  type ConfirmOpsTotpResult,
  type OpsTotpEnrollment,
} from "./application/operators/auth/totpEnrollment";
export {
  issueOpsSession,
  markOpsSessionTotpVerified,
  opsSessionView,
  resolveOpsSession,
  revokeOpsSession,
  type IssuedOpsSession,
} from "./application/operators/auth/opsSession";
export type { OpsAuthDependencies } from "./application/operators/auth/opsAuthDependencies";
export {
  formatOpsLogCursor,
  mergeOpsLogPage,
  newerOpsLogFirst,
  normalizeOpsLogInstant,
  parseOpsLogCursor,
  type OpsLogCursor,
} from "./domain/operators/opsLog";
export {
  opsUserQueryOf,
  type OpsUserMatch,
  type OpsUserQuery,
} from "./domain/operators/opsUserQuery";
export {
  createD1OpsUserDirectory,
  type OpsUserDirectory,
  type OpsUserIdentity,
  type OpsUserName,
} from "./infrastructure/d1/operators/opsUserDirectory";
