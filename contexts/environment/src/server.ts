export { environmentName, loadEnvironmentId } from "./infrastructure/environment-identity.ts";
export {
  CoreIdentityChangedError,
  CoreInputUnavailable,
  CoreRpcError,
  CoreSessionError,
  CoreSessions,
  isWriteOutcomeUnknown,
} from "./infrastructure/core-sessions.ts";
export type {
  CoreDocuments,
  CoreFeed,
  CoreGrid,
  CoreMachineTarget,
  CoreRunRequest,
  CoreSession,
  CoreSessionsOptions,
  CoreSubscriptionMessage,
} from "./infrastructure/core-sessions.ts";
export {
  LocalCoreSessionManager,
  type CoreIdentityChangedEvent,
  type LocalCoreManagerOptions,
  type LocalCoreSessionOpenedEvent,
  type LocalCoreStatusChangedEvent,
  type ManagedDirectorySnapshot,
} from "./infrastructure/local-core-manager.ts";
export {
  EnvironmentProjection,
  type CoreRawTerminal,
  type DocInvalidatedEvent,
  type EnvironmentDeltaOrigin,
  type EnvironmentProjectionOptions,
  type EnvironmentProjectionSnapshot,
  type EnvironmentTerminalDelta,
  type ProjectedLocalCoreView,
  type ProjectedTerminalCandidate,
} from "./infrastructure/environment-projection.ts";
export { runRelayConnector } from "./infrastructure/relay-connector.ts";
export { loadRelayIdentity } from "./infrastructure/relay-identity.ts";
export { scanLocalCoreSockets } from "./infrastructure/local-core-sockets.ts";
export {
  coreSocketPathSchema,
  coreSocketSource,
  listCoreCandidates,
  loadCoreSelection,
  reportCores,
  resolveCoreSource,
  saveCoreSelection,
} from "./infrastructure/core-source.ts";
export type { CoreCandidate, CoreReport, CoreSource } from "./contract.ts";
export { CoreChoice, type CoreChoiceOptions } from "./infrastructure/core-choice.ts";
export { CoreLog, type CoreLogRecordInput } from "./infrastructure/core-log.ts";
export {
  linkEnvironmentToAccount,
  loginEnvironment,
  LoginServiceError,
  type LinkedAccount,
  type LinkOptions,
  type LinkOutcome,
  type LoginOutcome,
} from "./infrastructure/account-login.ts";
export {
  checkAccountLink,
  loadAccountLink,
  type AccountLink,
  type AccountLinkState,
} from "./infrastructure/account-link.ts";
export {
  parseWorktreeList,
  RepositoryProjector,
  type RepositoryProjectorOptions,
} from "./infrastructure/repository-projection.ts";
export { RemoteRepositoryProjector } from "./infrastructure/remote-repository-projection.ts";
export {
  worktreeTarget,
  type NewWorktreeRequest,
  type WorktreeRejection,
} from "./infrastructure/worktree-add.ts";
export type { RepositoryProjection, RepositoryWorktree } from "./contract.ts";
