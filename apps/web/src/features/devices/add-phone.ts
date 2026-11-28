import {
  addDeviceCodeSchema,
  addDeviceLink,
  issuedTicketSchema,
  OWNER_ACCESS_PATHS,
  ticketStatusSchema,
  type TicketStatus,
} from "@sigo/access/contract";
import { accountProviderSchema, type AccountProvider } from "@sigo/accounts/contract";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { use } from "react";
import { z } from "zod";

import { cancelAddDeviceLogin, issueAddDeviceLogin } from "../account/account-api.ts";
import { accountEnvironmentsQuery, accountSessionQuery } from "../account/account-session.ts";
import { desktopEnvironmentsSchema, type DesktopWorkbench } from "../desktop/desktop-workbench.ts";
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { useDesktopAccount } from "../desktop/use-desktop.ts";
import type { EnvironmentClient } from "../environment/environment-api.ts";
import { requireLocalClient, useLocalClient } from "../environment/use-local-environment.ts";
import { WorkbenchContext } from "../workbench/workbench-context.ts";
import { useRefreshOwnerDevices } from "./owner-devices.ts";

// 「添加手机」（DeskAddPhone 画板）：二维码 = 环境本机签的 AddDeviceTicket（本机主人经 Companion API 要）
// + 账号服务签的一次性登录交接凭据。账号会话在哪里，登录交接就由谁签：桌面在主进程（Host），本机浏览器在本页。
// 同一时间只有一张码：换新码、关掉对话框都会作废上一张的 ticket 与登录凭据。

/** 放进二维码的账号部分：一次性登录交接凭据，连同服务与账号显示名。 */
export const addPhoneLoginSchema = z.object({
  service: z.string(),
  account: z.string(),
  provider: accountProviderSchema.optional(),
  token: z.string(),
  expiresAt: z.number().int(),
});
export type AddPhoneLogin = z.infer<typeof addPhoneLoginSchema>;

/** 签登录交接凭据的一方，以及对话框上显示的账号。 */
export interface AddPhoneAccount {
  display: { name: string; email: string; provider: AccountProvider | undefined; server: string };
  /** 签一张登录交接凭据；会话已失效等签不出时为 undefined。 */
  issueLogin(): Promise<AddPhoneLogin | undefined>;
  cancelLogin(token: string): Promise<void>;
  /** 账号里的电脑（「账号里的 N 台电脑」与这台电脑在账号里的名字）；读不到时为 undefined。 */
  computers(): Promise<{ id: string; name: string }[] | undefined>;
}

/** 能不能出码：没登录、这台电脑没挂到这个账号，或已就绪。 */
export type AddPhoneAccountState =
  | { kind: "pending" }
  | { kind: "signed_out" }
  | { kind: "unlinked" }
  | { kind: "ready"; account: AddPhoneAccount };

/** 窗口看到的二维码：链接与毫秒到期时间（取 ticket 与登录凭据中较早的一个）。 */
export type AddPhoneCode = { link: string; expiresAt: number } | { unavailable: "signed_out" };

function desktopAccount(
  desktop: DesktopWorkbench,
  state: ReturnType<typeof useDesktopAccount>["data"],
): AddPhoneAccountState {
  if (!state) return { kind: "pending" };
  if (state.kind !== "signed_in") return { kind: "signed_out" };
  if (state.link !== "linked") return { kind: "unlinked" };
  return {
    kind: "ready",
    account: {
      display: { ...state.account, provider: state.provider, server: state.server },
      async issueLogin() {
        const login = addPhoneLoginSchema
          .optional()
          .safeParse(await desktop.addDeviceLogin.issue());
        if (!login.success) throw new Error("Invalid add-device login.");
        return login.data;
      },
      cancelLogin: (token) => desktop.addDeviceLogin.cancel(token),
      async computers() {
        const environments = desktopEnvironmentsSchema.safeParse(await desktop.environments());
        return environments.success ? environments.data?.environments : undefined;
      },
    },
  };
}

/** 未选服务时的占位（查询不启用）。 */
const EMPTY = new URL("about:blank");

/** 账号状态：桌面读主进程，本机浏览器读本页登录的账号，且这台电脑要在该账号的「我的电脑」里。 */
export function useAddPhoneAccount(): AddPhoneAccountState {
  const desktop = useDesktopBridge();
  const workbench = use(WorkbenchContext);
  const desktopState = useDesktopAccount().data;
  const service = desktop ? undefined : workbench?.service;
  const local = workbench?.localEnvironmentId;
  const session = useQuery({ ...accountSessionQuery(service ?? EMPTY), enabled: Boolean(service) });
  const environments = useQuery({
    ...accountEnvironmentsQuery(service ?? EMPTY),
    enabled: Boolean(service && session.data),
  });
  if (desktop) return desktopAccount(desktop, desktopState);
  if (!service || local === undefined) return { kind: "signed_out" };
  if (session.isPending) return { kind: "pending" };
  const user = session.data?.user;
  if (!user) return { kind: "signed_out" };
  if (environments.isPending) return { kind: "pending" };
  if (!environments.data?.environments.some(({ id }) => id === local)) return { kind: "unlinked" };
  return {
    kind: "ready",
    account: {
      display: { name: user.name, email: user.email, provider: undefined, server: service.host },
      async issueLogin() {
        const login = await issueAddDeviceLogin(service);
        return { service: service.origin, account: user.name.trim() || user.email, ...login };
      },
      cancelLogin: (token) => cancelAddDeviceLogin(service, token),
      computers: () => Promise.resolve(environments.data?.environments),
    },
  };
}

/** 签出的一张码：作废时要用到的 ticket、登录凭据与签它的双方。 */
interface IssuedCode {
  client: EnvironmentClient;
  account: AddPhoneAccount;
  ticket: string;
  login: string;
}

async function issueTicket(client: EnvironmentClient) {
  return issuedTicketSchema.parse(
    await client.api.post(OWNER_ACCESS_PATHS.issueTicket, { json: {} }).json(),
  );
}

/**
 * 一个应用实例（QueryClient）里的「添加手机」码：同一时间只有一张，换新码、关掉对话框都会作废上一张。
 * 签码、查状态、作废分别在对话框和命令面板里调用，经同一个 QueryClient 拿到同一份状态。
 */
class AddPhoneCodes {
  #current: IssuedCode | undefined;

  /** 作废当前这张码（尽力而为：ticket 与登录凭据 5 分钟后也会自然失效）。 */
  async stop(): Promise<void> {
    const code = this.#current;
    this.#current = undefined;
    if (!code) return;
    await Promise.allSettled([
      code.client.api.post(OWNER_ACCESS_PATHS.cancelTicket, { json: { ticket: code.ticket } }),
      code.account.cancelLogin(code.login),
    ]);
  }

  /** 签一张新码（先作废上一张）。两边有一边签不出时，作废另一边已签好的部分。 */
  async start(client: EnvironmentClient, account: AddPhoneAccount): Promise<AddPhoneCode> {
    await this.stop();
    const [issued, login, computers] = await Promise.allSettled([
      issueTicket(client),
      account.issueLogin(),
      // 只用于手机确认页的「账号里的 N 台电脑」与电脑名，读不到就不显示数字。
      account.computers(),
    ]);
    const ticket = issued.status === "fulfilled" ? issued.value : undefined;
    const handoff = login.status === "fulfilled" ? login.value : undefined;
    if (!ticket || !handoff) {
      await Promise.allSettled([
        ticket &&
          client.api.post(OWNER_ACCESS_PATHS.cancelTicket, { json: { ticket: ticket.ticket } }),
        handoff && account.cancelLogin(handoff.token),
      ]);
      if (issued.status === "rejected") throw issued.reason;
      if (login.status === "rejected") throw login.reason;
      return { unavailable: "signed_out" };
    }
    this.#current = { client, account, ticket: ticket.ticket, login: handoff.token };
    const listed = computers.status === "fulfilled" ? computers.value : undefined;
    const self = listed?.find(({ id }) => id === ticket.environmentId);
    const code = addDeviceCodeSchema.parse({
      service: handoff.service,
      environmentId: ticket.environmentId,
      fingerprint: ticket.fingerprint,
      ticket: ticket.ticket,
      login: handoff.token,
      account: handoff.account.slice(0, 64),
      ...(handoff.provider && { provider: handoff.provider }),
      computer: (self?.name || ticket.computer).slice(0, 64) || "Sigo",
      ...(listed && listed.length > 0 && { computers: listed.length }),
    });
    return {
      link: addDeviceLink(code),
      expiresAt: Math.min(ticket.expiresAt, handoff.expiresAt),
    };
  }

  /** 当前这张码有没有被兑换；没有码时为 null。 */
  async status(): Promise<TicketStatus | null> {
    const code = this.#current;
    if (!code) return null;
    return ticketStatusSchema.parse(
      await code.client.api
        .post(OWNER_ACCESS_PATHS.ticketStatus, { json: { ticket: code.ticket } })
        .json(),
    );
  }
}

/** 每个 QueryClient（应用实例）一份；QueryClient 被回收时随之回收。 */
const codesByQueryClient = new WeakMap<QueryClient, AddPhoneCodes>();

function addPhoneCodes(queryClient: QueryClient): AddPhoneCodes {
  let codes = codesByQueryClient.get(queryClient);
  if (!codes) {
    codes = new AddPhoneCodes();
    codesByQueryClient.set(queryClient, codes);
  }
  return codes;
}

const addPhoneKey = ["add-phone"] as const;
/** 等待扫码时多久查一次这张码有没有被兑换。 */
const ADD_PHONE_STATUS_MS = 2_000;

/**
 * 「添加手机」对话框打开期间的二维码：打开时签一张码，`attempt` 变化（过期刷新、再添加一台）时换新码，
 * 关掉时由调用方 stop。码本身不缓存、不重试：每张都是一次性的。
 */
export function useAddPhoneCode(attempt: number, account: AddPhoneAccount) {
  const client = useLocalClient();
  const codes = addPhoneCodes(useQueryClient());
  return useQuery({
    queryKey: [...addPhoneKey, "code", attempt],
    queryFn: (): Promise<AddPhoneCode> => {
      return codes.start(requireLocalClient(client), account);
    },
    enabled: Boolean(client),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** 当前二维码的状态：等待中轮询，兑换后（「已连接」）或过期后停止；兑换后设备列表随之重读。 */
export function useAddPhoneStatus(attempt: number, enabled: boolean) {
  const refreshDevices = useRefreshOwnerDevices();
  const codes = addPhoneCodes(useQueryClient());
  return useQuery({
    queryKey: [...addPhoneKey, "status", attempt],
    queryFn: async () => {
      const status = await codes.status();
      if (status?.state === "redeemed") refreshDevices();
      return status;
    },
    enabled,
    retry: false,
    gcTime: 0,
    refetchInterval: (query) =>
      query.state.data?.state === "waiting" || query.state.data === undefined
        ? ADD_PHONE_STATUS_MS
        : false,
  });
}

/** 关掉对话框：作废还没被兑换的码。 */
export function useStopAddPhone(): () => void {
  const queryClient = useQueryClient();
  return () => {
    queryClient.removeQueries({ queryKey: addPhoneKey });
    void addPhoneCodes(queryClient).stop();
  };
}
