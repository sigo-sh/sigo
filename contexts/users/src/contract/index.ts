// `@sigla/users/contract`：users 的线上形状（ADR-0319 §1）——客户端端点描述符与 `SessionRpc` 契约，调用方（两壳 / bot / strategy）
// 与实现方（apps/server）共用。只许 import `zod`、`@sigla/contract-kit` 与其它 context 的 `/contract`（ESLint `contract-boundary`）。
export { USER_API_BASE } from "./base";
export {
  deviceSessionWireSchema,
  endDeviceSessionEndpoint,
  listDeviceSessionsEndpoint,
  renewComputerSessionEndpoint,
  type DeviceSessionWire,
} from "./deviceSessions";
export { listFavoritesEndpoint, syncFavoritesEndpoint, type FavoriteItemWire } from "./favorites";
export {
  enrollLoginDeviceEndpoint,
  listLoginDevicesEndpoint,
  loginDeviceRevocationEndpoint,
  revokeLoginDeviceEndpoint,
  type LoginDeviceWire,
} from "./loginDevices";
export {
  approvePairingEndpoint,
  cancelPairingEndpoint,
  declinePairingEndpoint,
  redeemPairingEndpoint,
  registerPairingEndpoint,
  scanPairingEndpoint,
  type PairingWebViewWire,
} from "./pairing";
export { sessionRpcContract, type SessionRpcContract } from "./sessionRpc";
export {
  createSignRequestEndpoint,
  enqueueAgentRemovalsEndpoint,
  getSignRequestEndpoint,
  listAgentRemovalsEndpoint,
  listSignRequestsEndpoint,
  MAX_PHONE_SIGN_ACTION_COUNT,
  rejectSignRequestEndpoint,
  SIGN_REQUEST_KIND_VALUES,
  signSignRequestEndpoint,
  type AgentRemovalWire,
  type SignRequestInitiatorViewWire,
  type SignRequestPhoneViewWire,
} from "./signRequests";
