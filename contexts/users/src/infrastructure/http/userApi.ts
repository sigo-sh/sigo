import ky from "ky";

import type { UserApi, UserApiProvider } from "../../application/ports";
import type { DeviceSession } from "../../domain/device-sessions/deviceSession";
import type { RelayedRemoval } from "../../domain/device-sessions/revocationView";
import type {
  LoginDevice,
  LoginDevicePage,
  LoginInstallation,
} from "../../domain/devices/loginDevice.types";
import type {
  FavoriteChange,
  FavoriteNetwork,
  FavoritePage,
} from "../../domain/favorites/favorites.types";
import type { PairingScan } from "../../domain/pairing/pairingScan.types";
import type { PhoneSignRequest } from "../../domain/sign-requests/phoneSignRequest.types";
import type { SignedExchangeBody } from "../../domain/sign-requests/signedExchangeBody";
import type { SignatureRsv } from "../../domain/sign-requests/signRequest";
import type { ProfileUpdate } from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import {
  decodeAgentRemovals,
  decodeApprovedPairing,
  decodePairingScan,
  decodePhoneSignRequests,
  deviceSessionFromWire,
} from "./pairingWire";
import { mapUserApiError } from "./userApiErrorMapping";
import { bearerHeaders, createUserContractClient } from "./userContractClient";
import {
  decodeDeviceRevocation,
  decodeFavoritePage,
  decodeFavoriteResults,
  decodeLoginDevice,
  decodeLoginDevices,
} from "./userDataWire";
import {
  decodeFollowPage,
  decodeLoginChallenge,
  decodeNullablePublicUserProfile,
  decodePublicUserProfile,
  decodeSessionResult,
  decodeTraderRecommendationRows,
  decodeTraderSearchRows,
  decodeUserBlock,
  decodeUserFollowing,
  decodeUsernameAvailability,
  decodeUserProfile,
} from "./userWire";

export interface UserDataApi {
  deviceRevocation(
    token: string,
    deviceId: string,
    generation: number,
  ): Promise<"revoking" | "revoked">;
  readFavorites(
    token: string,
    network: FavoriteNetwork,
    cursor: string | null,
  ): Promise<FavoritePage>;
  syncFavorites(
    token: string,
    network: FavoriteNetwork,
    operations: readonly FavoriteChange[],
  ): Promise<ReturnType<typeof decodeFavoriteResults>>;
  enrollDevice(token: string, installation: LoginInstallation): Promise<LoginDevice>;
  listDevices(token: string, cursor: string | null): Promise<LoginDevicePage>;
  revokeDevice(
    token: string,
    deviceId: string,
    generation: number,
  ): Promise<"revoking" | "revoked">;
  // ── 扫码配对 / 设备会话 / 手机待签请求（ADR-0207，手机 mobile 会话）──
  scanPairing(token: string, pairingId: string): Promise<PairingScan>;
  /** 手机在确认窗取消：作废配对，Web 收到 `declined` 帧自动换码（ADR-0208 §5）。 */
  declinePairing(token: string, pairingId: string, scanTicket: string): Promise<void>;
  /** 扫码后名额被占满 → 409 `COMPUTER_LIMIT`。 */
  approvePairing(
    token: string,
    pairingId: string,
    body: {
      readonly scanTicket: string;
      readonly challengeId: string;
      readonly signature: string;
      readonly actions: readonly SignedExchangeBody[];
    },
  ): Promise<{ readonly agentName: string }>;
  listDeviceSessions(token: string): Promise<DeviceSession[]>;
  /** 结束本人的一条设备会话（幂等；agent 撤销另走 `enqueueAgentRemovals`）。 */
  endDeviceSession(token: string, sessionId: string): Promise<void>;
  pendingSignRequests(token: string): Promise<PhoneSignRequest[]>;
  signSignRequest(
    token: string,
    requestId: string,
    signatures: readonly SignatureRsv[],
  ): Promise<void>;
  rejectSignRequest(token: string, requestId: string): Promise<void>;
  enqueueAgentRemovals(
    token: string,
    items: readonly { readonly sessionId: string; readonly request: SignedExchangeBody }[],
  ): Promise<void>;
  /** 撤销中继进度（SIGLA-1710：手机据此区分「等待链上确认」与「中继失败」）。 */
  readAgentRemovals(token: string): Promise<RelayedRemoval[]>;
}

/** 第一方用户 API 的基础路径（OpenAPI `servers[0].url`）。 */
const USER_API_PATH = "/api/user/v1";
const DEFAULT_TIMEOUT_MS = 15_000;

export interface UserApiClientOptions {
  readonly loginInstallation?: () => Promise<LoginInstallation>;
  /** 测试注入用；生产留空走全局 fetch。 */
  readonly fetch?: typeof globalThis.fetch;
  /**
   * 本次构建已知的 API origin 集合（生产传 `knownApiOrigins`）。给了就只允许这些 origin，
   * 防止被篡改的会话记录把 token 发到未知主机；不给 = 只校验 http(s) 绝对 origin（测试用）。
   */
  readonly knownOrigins?: () => readonly string[];
}

/**
 * 用户 API 的 ky 实现（SIGLA-1631）。**按 origin 取客户端**，不是全局单例：
 * 会话记录属于哪个环境，就用哪个环境的客户端（退出、两环境撤销都不串）。
 *
 * 🔒 绝不在这里打印 / 记录请求或响应：token 在 `Authorization`，钱包地址、签名都在 body。
 */
interface UserApiClientProvider extends UserApiProvider {
  forOrigin(origin: string): UserApi & UserDataApi;
}

export function createUserApi(options: UserApiClientOptions): UserApiClientProvider {
  return {
    forOrigin(apiOrigin) {
      const origin = normalizeKnownOrigin(apiOrigin, options.knownOrigins);
      return createOriginApi(origin, options.fetch, options.loginInstallation);
    },
  };
}

function createOriginApi(
  origin: string,
  fetch: typeof globalThis.fetch | undefined,
  readInstallation: UserApiClientOptions["loginInstallation"],
): UserApi & UserDataApi {
  function requestUrl(path: string): string {
    return `${origin}${USER_API_PATH}${path}`;
  }
  const contract = createUserContractClient(origin, { timeoutMs: DEFAULT_TIMEOUT_MS, fetch });

  async function send<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw await mapUserApiError(error);
    }
  }

  function baseOptions(accessToken?: string) {
    return {
      timeout: DEFAULT_TIMEOUT_MS,
      retry: 0,
      ...(fetch === undefined ? {} : { fetch }),
      ...(accessToken === undefined ? {} : { headers: { Authorization: `Bearer ${accessToken}` } }),
    };
  }

  function followingRequest(method: "get" | "put" | "delete", token: string, userId: string) {
    return send(async () =>
      decodeUserFollowing(
        await ky[method](
          requestUrl(`/me/following/${encodeURIComponent(userId)}`),
          baseOptions(token),
        ).json<unknown>(),
        userId,
      ),
    );
  }

  function blockRequest(method: "get" | "put" | "delete", token: string, userId: string) {
    return send(async () =>
      decodeUserBlock(
        await ky[method](
          requestUrl(`/me/blocks/${encodeURIComponent(userId)}`),
          baseOptions(token),
        ).json<unknown>(),
        userId,
      ),
    );
  }

  const path = (segment: string) => encodeURIComponent(segment);

  return {
    listFollows: (userId, direction, cursor, limit) =>
      send(async () => {
        if (!Number.isInteger(limit) || limit < 1 || limit > 50)
          throw new UserApiError("validation");
        return decodeFollowPage(
          await ky
            .get(requestUrl(`/users/${encodeURIComponent(userId)}/${direction}`), {
              ...baseOptions(),
              searchParams: { limit, ...(cursor === null ? {} : { cursor }) },
            })
            .json<unknown>(),
        );
      }),
    getFollowing: (token, userId) => followingRequest("get", token, userId),
    followUser: (token, userId) => followingRequest("put", token, userId),
    unfollowUser: (token, userId) => followingRequest("delete", token, userId),
    getBlock: (token, userId) => blockRequest("get", token, userId),
    blockUser: (token, userId) => blockRequest("put", token, userId),
    unblockUser: (token, userId) => blockRequest("delete", token, userId),
    getPublicProfile: (userId) =>
      send(async () => {
        const user = decodePublicUserProfile(
          await ky
            .get(requestUrl(`/users/${encodeURIComponent(userId)}`), baseOptions())
            .json<unknown>(),
        );
        if (user.userId !== userId) throw new UserApiError("malformed");
        return user;
      }),
    findPublicUser: (username) =>
      send(async () => {
        const user = decodePublicUserProfile(
          await ky
            .get(requestUrl(`/users/by-username/${encodeURIComponent(username)}`), baseOptions())
            .json<unknown>(),
        );
        if (user.username !== username) throw new UserApiError("malformed");
        return user;
      }),
    findPublicUserByAddress: (address) =>
      send(async () => {
        const user = decodeNullablePublicUserProfile(
          await ky
            .get(requestUrl(`/users/by-address/${encodeURIComponent(address)}`), baseOptions())
            .json<unknown>(),
        );
        if (user !== null && user.walletAddress?.toLowerCase() !== address.toLowerCase())
          throw new UserApiError("malformed");
        return user;
      }),
    searchTraders: (query) =>
      send(async () =>
        decodeTraderSearchRows(
          await ky
            .get(requestUrl("/traders/search"), {
              ...baseOptions(),
              searchParams: { q: query },
            })
            .json<unknown>(),
        ),
      ),
    listRecommendedTraders: () =>
      send(async () =>
        decodeTraderRecommendationRows(
          await ky.get(requestUrl("/traders/recommended"), baseOptions()).json<unknown>(),
        ),
      ),
    scanPairing: (token, pairingId) =>
      send(async () =>
        decodePairingScan(
          await ky
            .post(requestUrl(`/pairings/${path(pairingId)}/scan`), {
              ...baseOptions(token),
              json: {},
            })
            .json<unknown>(),
        ),
      ),
    declinePairing: (token, pairingId, scanTicket) =>
      send(async () => {
        await ky.post(requestUrl(`/pairings/${path(pairingId)}/decline`), {
          ...baseOptions(token),
          json: { scanTicket },
        });
      }),
    approvePairing: (token, pairingId, body) =>
      send(async () =>
        decodeApprovedPairing(
          await ky
            .post(requestUrl(`/pairings/${path(pairingId)}/approve`), {
              ...baseOptions(token),
              json: body,
            })
            .json<unknown>(),
        ),
      ),
    listDeviceSessions: (token) =>
      send(async () =>
        (await contract.listDeviceSessions({}, { headers: bearerHeaders(token) })).items.map(
          deviceSessionFromWire,
        ),
      ),
    endDeviceSession: (token, sessionId) =>
      send(async () => {
        await ky.delete(requestUrl(`/me/sessions/${path(sessionId)}`), baseOptions(token));
      }),
    pendingSignRequests: (token) =>
      send(async () =>
        decodePhoneSignRequests(
          await ky.get(requestUrl("/me/sign-requests"), baseOptions(token)).json<unknown>(),
        ),
      ),
    signSignRequest: (token, requestId, signatures) =>
      send(async () => {
        await ky.post(requestUrl(`/me/sign-requests/${path(requestId)}/signature`), {
          ...baseOptions(token),
          json: { signatures },
        });
      }),
    rejectSignRequest: (token, requestId) =>
      send(async () => {
        await ky.post(requestUrl(`/me/sign-requests/${path(requestId)}/rejection`), {
          ...baseOptions(token),
          json: {},
        });
      }),
    enqueueAgentRemovals: (token, items) =>
      send(async () => {
        await ky.post(requestUrl("/me/agent-removals"), { ...baseOptions(token), json: { items } });
      }),
    readAgentRemovals: (token) =>
      send(async () =>
        decodeAgentRemovals(
          await ky.get(requestUrl("/me/agent-removals"), baseOptions(token)).json<unknown>(),
        ),
      ),
    deviceRevocation: (token, deviceId, generation) =>
      send(async () =>
        decodeDeviceRevocation(
          await ky
            .get(requestUrl(`/me/devices/${encodeURIComponent(deviceId)}/revocation`), {
              ...baseOptions(token),
              searchParams: { generation },
            })
            .json<unknown>(),
        ),
      ),
    readFavorites: (token, network, cursor) =>
      send(async () =>
        decodeFavoritePage(
          await ky
            .get(requestUrl("/me/favorites"), {
              ...baseOptions(token),
              searchParams: { network, ...(cursor === null ? {} : { cursor }) },
            })
            .json<unknown>(),
        ),
      ),
    syncFavorites: (token, network, operations) =>
      send(async () =>
        decodeFavoriteResults(
          await ky
            .post(requestUrl("/me/favorites/sync"), {
              ...baseOptions(token),
              json: { network, operations },
            })
            .json<unknown>(),
        ),
      ),
    enrollDevice: (token, installation) =>
      send(async () =>
        decodeLoginDevice(
          await ky
            .post(requestUrl("/me/devices/current"), {
              ...baseOptions(token),
              json: installation,
            })
            .json<unknown>(),
        ),
      ),
    listDevices: (token, cursor) =>
      send(async () =>
        decodeLoginDevices(
          await ky
            .get(requestUrl("/me/devices"), {
              ...baseOptions(token),
              searchParams: cursor === null ? {} : { cursor },
            })
            .json<unknown>(),
        ),
      ),
    revokeDevice: (token, deviceId, generation) =>
      send(async () =>
        decodeDeviceRevocation(
          await ky
            .delete(requestUrl(`/me/devices/${encodeURIComponent(deviceId)}`), {
              ...baseOptions(token),
              searchParams: { generation },
            })
            .json<unknown>(),
        ),
      ),
    createLoginChallenge: (walletAddress) =>
      send(async () =>
        decodeLoginChallenge(
          await ky
            .post(requestUrl("/auth/challenges"), {
              ...baseOptions(),
              json: { walletAddress },
            })
            .json<unknown>(),
        ),
      ),
    createSession: (challengeId, signature) =>
      send(async () => {
        const installation = await readInstallation?.();
        return decodeSessionResult(
          await ky
            .post(requestUrl("/auth/session"), {
              ...baseOptions(),
              json: { challengeId, signature, ...(installation ? { installation } : {}) },
            })
            .json<unknown>(),
        );
      }),
    refreshSession: (refreshToken) =>
      send(async () =>
        decodeSessionResult(
          await ky
            .post(requestUrl("/auth/refresh"), { ...baseOptions(), json: { refreshToken } })
            .json<unknown>(),
        ),
      ),
    getOwnProfile: (accessToken) =>
      send(async () =>
        decodeUserProfile(
          await ky.get(requestUrl("/me"), baseOptions(accessToken)).json<unknown>(),
        ),
      ),
    updateOwnProfile: (accessToken, update) =>
      send(async () =>
        decodeUserProfile(
          await ky
            .patch(requestUrl("/me"), {
              ...baseOptions(accessToken),
              json: profileUpdateBody(update),
            })
            .json<unknown>(),
        ),
      ),
    uploadOwnAvatar: (accessToken, image) =>
      send(async () =>
        decodeUserProfile(
          await ky
            .post(requestUrl("/me/avatar"), {
              ...baseOptions(accessToken),
              body: image,
              headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": image.type },
            })
            .json<unknown>(),
        ),
      ),
    removeOwnAvatar: (accessToken) =>
      send(async () =>
        decodeUserProfile(
          await ky.delete(requestUrl("/me/avatar"), baseOptions(accessToken)).json<unknown>(),
        ),
      ),
    setOwnUsername: (accessToken, username) =>
      send(async () =>
        decodeUserProfile(
          await ky
            .put(requestUrl("/me/username"), {
              ...baseOptions(accessToken),
              json: { username },
            })
            .json<unknown>(),
        ),
      ),
    checkUsernameAvailability: (accessToken, username) =>
      send(async () =>
        decodeUsernameAvailability(
          await ky
            .get(
              requestUrl(`/usernames/${encodeURIComponent(username)}/availability`),
              baseOptions(accessToken),
            )
            .json<unknown>(),
        ),
      ),
    revokeSession: (accessToken) =>
      send(async () => {
        await ky.delete(requestUrl("/auth/session"), baseOptions(accessToken));
      }),
  };
}

/** 只接受 http(s) 绝对 origin；给了 knownOrigins 时还必须在其中，否则安全失败。 */
function normalizeKnownOrigin(
  apiOrigin: string,
  knownOrigins: (() => readonly string[]) | undefined,
): string {
  let parsed: URL;
  try {
    parsed = new URL(apiOrigin);
  } catch {
    throw new UserApiError("unavailable");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
    throw new UserApiError("unavailable");
  if (parsed.origin !== apiOrigin) throw new UserApiError("unavailable");
  if (knownOrigins !== undefined) {
    let allowed: readonly string[];
    try {
      allowed = knownOrigins();
    } catch {
      throw new UserApiError("unavailable");
    }
    if (!allowed.includes(parsed.origin)) throw new UserApiError("unavailable");
  }
  return parsed.origin;
}

function profileUpdateBody(update: ProfileUpdate): Record<string, unknown> {
  return {
    ...(update.displayName === undefined ? {} : { displayName: update.displayName }),
    ...(update.bio === undefined ? {} : { bio: update.bio }),
    ...(update.showTradingStats === undefined ? {} : { showTradingStats: update.showTradingStats }),
    ...(update.discoverable === undefined ? {} : { discoverable: update.discoverable }),
  };
}
