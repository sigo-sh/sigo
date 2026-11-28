import { formatUserCode } from "@sigo/accounts/contract";
import {
  ACCOUNT_LINK_PATH,
  ACCOUNT_LINK_STATUS_PATH,
  accountLinkStatusSchema,
  type AccountLinkStatus,
} from "@sigo/environment/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Alert, AlertDescription, Button, Skeleton } from "../../ui/index.ts";
import { decideDevice, readDeviceReview } from "../account/account-api.ts";
import { accountEnvironmentsQuery } from "../account/account-session.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";

// 本机工作台页面「这台电脑」一节（SIGO-163）：把这台电脑挂到当前登录的账号。Companion 走与 `sigo login` 同一个
// 设备码实现，页面已登录同一个服务，直接在本页批准短码；也可以照常在别的设备上打开确认地址。没有专门画板，
// 沿用设备码确认页（DeviceConfirm）的短码样式和 Web「账号与设备」的布局。

/** 等确认时多久读一次进展。 */
const STATUS_POLL_MS = 1_500;

const failures: Record<string, string> = {
  denied: "短码被拒绝了，这台电脑没有挂到账号。",
  expired: "短码已过期，请重新开始。",
  quota_reached: "账号的电脑已达上限，先在「我的电脑」里解除一台再试。",
  environment_taken: "这台电脑已经挂在另一个账号上。",
  failed: "连不上账号服务，请检查网络后重试。",
};

function useAccountLink(service: URL) {
  const { client } = useWorkbench();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ["account-link", client.target.environmentId],
    queryFn: async ({ signal }): Promise<AccountLinkStatus> => {
      const status = accountLinkStatusSchema.parse(
        await client.api.post(ACCOUNT_LINK_STATUS_PATH, { json: {}, signal }).json(),
      );
      // 刚挂上：「我的电脑」列表（侧栏的其他电脑）随之重读。
      if (status.login?.state === "linked")
        void queryClient.invalidateQueries({
          queryKey: accountEnvironmentsQuery(service).queryKey,
        });
      return status;
    },
    retry: false,
    refetchInterval: ({ state }) =>
      state.data?.login?.state === "pending" ? STATUS_POLL_MS : false,
  });
}

/** 已挂在本服务上：显示一行说明；挂在别的服务上时也照实写出。 */
function Linked({ linked, service }: { linked: { service: string }; service: URL }) {
  return (
    <p className="m-0 text-body-sm text-fg-muted">
      {linked.service === service.origin
        ? "这台电脑已挂到这个账号，账号下的其他设备能在「我的电脑」里看到它。"
        : `这台电脑挂在 ${linked.service} 上。`}
    </p>
  );
}

export function LocalAccountLink({ service }: { service: URL }) {
  const { client } = useWorkbench();
  const queryClient = useQueryClient();
  const status = useAccountLink(service);
  const begin = useMutation({
    mutationFn: async () =>
      accountLinkStatusSchema.parse(
        await client.api.post(ACCOUNT_LINK_PATH, { json: { service: service.origin } }).json(),
      ),
    onSuccess: (next) =>
      queryClient.setQueryData(["account-link", client.target.environmentId], next),
  });
  // 本页已登录同一个服务：读短码即认领到本账号，再批准。结果未知时不自动重试。
  const approve = useMutation({
    mutationFn: async (userCode: string) => {
      const review = await readDeviceReview(service, userCode);
      if (review?.status !== "pending") throw new Error("Device code is no longer pending.");
      await decideDevice(service, userCode, "approve");
    },
    onSuccess: () => status.refetch(),
  });
  const login = status.data?.login;
  if (status.isPending) return <Skeleton className="h-10 w-full" />;
  if (status.isError)
    return (
      <Alert variant="destructive">
        <AlertDescription>读不到这台电脑的账号状态，确认 Companion 在运行后刷新。</AlertDescription>
      </Alert>
    );
  const linked = status.data.linked;
  if (login?.state === "pending" && login.userCode)
    return (
      <div className="flex flex-col gap-3">
        <p className="m-0 text-body-sm">核对短码后在本页确认，这台电脑就会挂到当前账号上。</p>
        <p
          aria-label="短码"
          className="m-0 rounded-container border border-line py-3 text-center font-mono text-title-lg font-medium tracking-[0.12em]"
        >
          {formatUserCode(login.userCode)}
        </p>
        {approve.isError && (
          <Alert variant="destructive">
            <AlertDescription>没有确认成功。短码可能已过期，请重新开始。</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="primary"
            loading={approve.isPending}
            onClick={() => approve.mutate(login.userCode ?? "")}
          >
            确认挂到账号
          </Button>
          {login.verificationUri && (
            <a
              href={login.verificationUri}
              target="_blank"
              rel="noreferrer"
              className="text-body-sm"
            >
              在别的设备上确认
            </a>
          )}
        </div>
      </div>
    );
  const failure = login && login.state !== "linked" ? failures[login.state] : undefined;
  return (
    <div className="flex flex-col items-start gap-2">
      {linked ? (
        <Linked linked={linked} service={service} />
      ) : (
        <p className="m-0 text-body-sm text-fg-muted">
          这台电脑还没有挂到账号。挂上后，账号下的手机和浏览器能经中继打开它。
        </p>
      )}
      {failure && (
        <Alert variant="destructive">
          <AlertDescription>{failure}</AlertDescription>
        </Alert>
      )}
      {begin.isError && (
        <Alert variant="destructive">
          <AlertDescription>没有开始成功，请重试。</AlertDescription>
        </Alert>
      )}
      {linked?.service !== service.origin && (
        <Button
          type="button"
          variant="secondary"
          loading={begin.isPending}
          onClick={() => begin.mutate()}
        >
          把这台电脑挂到账号
        </Button>
      )}
    </div>
  );
}
