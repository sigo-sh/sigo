// [[首页快照]]（ADR-0240）：把上次的 `/me` 与 bot 列表加密落盘，冷启动先回灌进 React Query 缓存再发请求，
// 所有读 `useBotAccess` / `useBots` 的面首帧就有内容，不各写一遍。只作展示：写动作仍由服务端把关，后台请求回来即覆盖。
import { useQuery, type QueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { Network } from "@sigla/shared-kernel";

import type { BotView } from "../../domain/value-objects/chatProtocol";
import { decodeBotAccess, type BotAccess } from "../../infrastructure/client/botAccessApi";
import { decodeBots } from "../../infrastructure/client/botApi";
import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { useBotRuntime } from "../providers/botRuntimeSlot";
import { threadOwnerOf } from "../thread/threadStore";
import { botAccessKey, botsKey } from "./botKeys";

// 与线程副本同库同钥（清除同生共死）；线程记录的会话键恒以 `bot:` 开头，不会撞。
const ACCESS_RECORD = "home:access";
const BOTS_RECORD = "home:bots";

/** 记录里存 wire 形状，读出来走与网络响应同一份解码：BotView 改形状后旧快照解不出来即弃，不把缺字段的对象交给 UI。 */
function accessWire(access: BotAccess & { readonly status: "ok" }): unknown {
  return {
    status: "ok",
    owner: {
      status: access.ownerStatus,
      purgeAt: access.purgeAt,
      keyFailures: access.keyFailures,
      // 摘要不留接入方式：`keyFailures` 为 null ⇔ 托管（`OwnerView` 的口径），按它还原线上形状
      modelAccess: access.keyFailures === null ? "hosted" : "byok",
    },
  };
}

function decodedOrUndefined<T>(value: unknown, decode: (body: unknown) => T): T | undefined {
  if (value === null || value === undefined) return undefined;
  try {
    return decode(value);
  } catch (error) {
    console.warn("[Bot] Discarded unreadable home snapshot", error);
    return undefined;
  }
}

/** 回灌：缓存里已有（本进程拉过）就不动，快照绝不盖新数据。读失败等同没有快照。 */
async function hydrateBotHome(
  client: QueryClient,
  runtime: BotRuntime,
  network: Network,
  session: BotOwnerSession,
): Promise<true> {
  const port = runtime.homeSnapshot;
  if (port === null) return true;
  const owner = threadOwnerOf(runtime, session);
  try {
    const [access, bots] = await Promise.all([
      port.read(owner, ACCESS_RECORD),
      port.read(owner, BOTS_RECORD),
    ]);
    const accessKey = botAccessKey(runtime, network, session);
    const listKey = botsKey(runtime, network, session);
    const cachedAccess = decodedOrUndefined(access, decodeBotAccess);
    if (cachedAccess !== undefined && client.getQueryData(accessKey) === undefined)
      client.setQueryData(accessKey, cachedAccess);
    const cachedBots = decodedOrUndefined(bots, decodeBots);
    if (cachedBots !== undefined && client.getQueryData(listKey) === undefined)
      client.setQueryData(listKey, cachedBots);
  } catch (error) {
    console.warn("[Bot] Couldn’t read home snapshot", error);
  }
  return true;
}

/**
 * 快照回灌是否已结束（有没有读到都算）。网络读等它：免得「骨架闪一下再换成列表」。
 * 只读本机，不受屏需求和联网状态限制（离线也要出列表，`networkMode: "always"`）。
 */
export function useBotHomeHydrated(session: BotOwnerSession | null | undefined): boolean {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  const query = useQuery({
    queryKey: [
      "bot-home-hydration",
      network,
      session == null ? null : threadOwnerOf(runtime, session),
      session?.revision,
    ],
    queryFn: ({ client }) => {
      if (session == null) throw new Error("Bot home hydration disabled");
      return hydrateBotHome(client, runtime, network, session);
    },
    enabled: session != null,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    networkMode: "always",
  });
  return query.isSuccess;
}

/** 写之前核对会话仍在：登出清完副本后才回来的响应，不能把上一个身份的数据写回盘。 */
function remember(
  runtime: BotRuntime,
  session: BotOwnerSession,
  write: (owner: string) => Promise<void>,
): void {
  if (runtime.homeSnapshot === null) return;
  void runtime
    .readOwnerCredential(session)
    .then((credential) =>
      credential.kind === "ok" ? write(threadOwnerOf(runtime, session)) : undefined,
    )
    .catch((error: unknown) => console.warn("[Bot] Couldn’t save home snapshot", error));
}

/** 只记 `ok`：维护中 / 会话失效是当下的判定，不该在下次冷启动时重放。 */
export function rememberBotAccess(
  runtime: BotRuntime,
  session: BotOwnerSession,
  access: BotAccess,
): void {
  const port = runtime.homeSnapshot;
  if (port === null || access.status !== "ok") return;
  remember(runtime, session, (owner) => port.write(owner, ACCESS_RECORD, accessWire(access)));
}

/** 空列表不记：「没有 bot」必须来自服务端，否则别的设备刚建的 bot 会先闪一下空态（同 ADR-0229「空要有依据」）。 */
export function rememberBots(
  runtime: BotRuntime,
  session: BotOwnerSession,
  bots: readonly BotView[],
): void {
  const port = runtime.homeSnapshot;
  if (port === null) return;
  remember(runtime, session, (owner) =>
    bots.length === 0 ? port.remove(owner, BOTS_RECORD) : port.write(owner, BOTS_RECORD, { bots }),
  );
}
