// 模型凭证与模型槽的读与写（SIGLA-1655 / SIGLA-1986）。所有者 = 当前活跃可签账户的 Sigla 用户会话（SIGLA-1631 统一后）；token 不进
// queryKey，每次请求现从 Keychain 取（同 `useBotAccess`）。写完同时刷新 `bot-access`（`/me` 的 keyFailures 决定要不要挂失效
// 横幅）与 `bot-model-access`（第一份凭证切 byok、删最后一份回 hosted，ADR-0241）。
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import type { ModelSlots } from "../../domain/entities/modelCredential";
import {
  BotCredentialError,
  createBotCredentialApi,
  type AddCredentialRequest,
  type AddCustomEndpointRequest,
  type DiscoverModelsRequest,
  type RemoveCredentialRequest,
  type RotateCredentialRequest,
} from "../../infrastructure/client/botCredentialApi";
import type {
  ModelAccessRuntime,
  OwnerSessionRef,
} from "../../infrastructure/client/modelAccessRuntime";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import { useModelAccessRuntime } from "../providers/modelAccessRuntimeSlot";

type CredentialApi = ReturnType<typeof createBotCredentialApi>;

function ownerKey(
  runtime: ModelAccessRuntime,
  network: Network,
  session: OwnerSessionRef | null | undefined,
) {
  return [
    network,
    runtime.botOrigin(),
    session?.walletAddress,
    session?.userId,
    session?.revision,
  ] as const;
}

function credentialsKey(
  runtime: ModelAccessRuntime,
  network: Network,
  session: OwnerSessionRef | null | undefined,
) {
  return ["bot-credentials", ...ownerKey(runtime, network, session)] as const;
}

function modelSlotsKey(
  runtime: ModelAccessRuntime,
  network: Network,
  session: OwnerSessionRef | null | undefined,
) {
  return ["bot-model-slots", ...ownerKey(runtime, network, session)] as const;
}

function withApi<T>(
  runtime: ModelAccessRuntime,
  session: OwnerSessionRef | null | undefined,
  run: (api: CredentialApi) => Promise<T>,
): Promise<T> {
  return withOwnerSession(runtime, session, {
    run: (origin, accessToken) => run(createBotCredentialApi(origin, accessToken)),
    error: (kind) =>
      new BotCredentialError(kind === "session_invalid" ? "session_invalid" : "unknown"),
    isSessionInvalid: (error) =>
      error instanceof BotCredentialError && error.failure === "session_invalid",
  });
}

/** 设置页的凭证读（含 OpenRouter / DeepSeek 余额，服务端现查）；空 = 还没接模型。屏失焦 / 进后台不拉（ADR-0130）。 */
export function useBotCredentials(
  session: OwnerSessionRef | null | undefined,
  demand: MarketDataDemand,
) {
  const runtime = useModelAccessRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: credentialsKey(runtime, network, session),
    queryFn: () => withApi(runtime, session, (api) => api.list()),
    enabled: session != null && demand.data,
  });
}

/** 两个模型槽；null = 还没接模型。 */
export function useBotModelSlots(
  session: OwnerSessionRef | null | undefined,
  demand: MarketDataDemand,
) {
  const runtime = useModelAccessRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: modelSlotsKey(runtime, network, session),
    queryFn: () => withApi(runtime, session, (api) => api.slots()),
    enabled: session != null && demand.data,
  });
}

/** 自定义端点开没开放（KV 开关，SIGLA-1996）：关着时入口不显示。读失败 / 还没回 = 不显示。 */
export function useCustomEndpointsEnabled(
  session: OwnerSessionRef | null | undefined,
  demand: MarketDataDemand,
): boolean {
  const runtime = useModelAccessRuntime();
  const network = useCurrentNetwork();
  const query = useQuery({
    queryKey: ["bot-custom-endpoints", ...ownerKey(runtime, network, session)] as const,
    queryFn: () => withApi(runtime, session, (api) => api.customEndpointsEnabled()),
    enabled: session != null && demand.data,
  });
  return query.data === true;
}

/**
 * 填完地址和 key 后探测端点的 `/models`。不是写：不刷新别的读、不计入「写请求在途」；`variables` 里有明文 key，同样不留缓存。
 */
export function useDiscoverEndpointModels(session: OwnerSessionRef | null | undefined) {
  const runtime = useModelAccessRuntime();
  return useMutation({
    gcTime: 0,
    mutationFn: (input: DiscoverModelsRequest) =>
      withApi(runtime, session, (api) => api.discoverModels(input)),
  });
}

const CREDENTIAL_WRITE_KEY = ["bot-credential-write"] as const;

/** 有凭证写请求在途（验活最长约 75 s）。请求中止不了，弹窗在这期间不让关，否则用户以为取消了、key 却存上了。 */
export function useBotCredentialWriting(): boolean {
  return useIsMutating({ mutationKey: CREDENTIAL_WRITE_KEY }) > 0;
}

function useCredentialWrite<TInput, TResult>(
  session: OwnerSessionRef | null | undefined,
  write: (api: CredentialApi, input: TInput) => Promise<TResult>,
) {
  const runtime = useModelAccessRuntime();
  const queryClient = useQueryClient();
  // 写成败都可能改服务端状态（失败的重新检查也会写 invalid_key / out_of_credit），几份读都要跟上；成功时等读回来才算写完
  const refresh = () =>
    Promise.all(
      ["bot-credentials", "bot-model-slots", "bot-access", "bot-model-access"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
  return useMutation({
    mutationKey: CREDENTIAL_WRITE_KEY,
    // `variables` 里有明文 key：观察者一卸载就从 mutation 缓存清掉，不留默认的 5 分钟
    gcTime: 0,
    mutationFn: (input: TInput) => withApi(runtime, session, (api) => write(api, input)),
    onSuccess: refresh,
    onError: refresh,
  });
}

export function useAddBotCredential(session: OwnerSessionRef | null | undefined) {
  return useCredentialWrite(session, (api, input: AddCredentialRequest) => api.add(input));
}

export function useAddCustomEndpoint(session: OwnerSessionRef | null | undefined) {
  return useCredentialWrite(session, (api, input: AddCustomEndpointRequest) =>
    api.addCustomEndpoint(input),
  );
}

export function useRotateBotCredential(session: OwnerSessionRef | null | undefined) {
  return useCredentialWrite(session, (api, input: RotateCredentialRequest) => api.rotate(input));
}

export function useSetBotModelSlots(session: OwnerSessionRef | null | undefined) {
  return useCredentialWrite(session, (api, input: ModelSlots) => api.setSlots(input));
}

export function useVerifyBotCredential(session: OwnerSessionRef | null | undefined) {
  return useCredentialWrite(session, (api, credentialId: string) => api.verify(credentialId));
}

export function useDeleteBotCredential(session: OwnerSessionRef | null | undefined) {
  return useCredentialWrite(session, (api, input: RemoveCredentialRequest) => api.remove(input));
}
