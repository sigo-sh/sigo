import { formatUserCode } from "@herdbeat/accounts/contract";
import { useMutation, useQuery } from "@tanstack/react-query";

import {
  clearPendingUserCode,
  decideDevice,
  readAccountEnvironments,
  readDeviceReview,
} from "./account-api.ts";
import { AccountHeader } from "./account-chrome.tsx";
import { Alert, AlertDescription, Button, Skeleton } from "./ui/index.ts";

// `herdbeat login` 的确认页：用户核对终端里的短码后批准或拒绝。没有专门画板，沿用 WebPair 的窄栏布局
// 与 WebEnvironments 的顶栏（设计稿 README「连接与账号」）。

function myComputersHref(service: URL) {
  const href = new URL("/", window.location.href);
  href.searchParams.set("service", service.origin);
  return href.pathname + href.search;
}

function Finished({ service, title, children }: { service: URL; title: string; children: string }) {
  return (
    <div className="flex flex-col gap-4 text-center">
      <h1 className="m-0 text-[22px] leading-7 font-semibold">{title}</h1>
      <p className="m-0 text-[14px] leading-[21px]">{children}</p>
      <a className="text-[13px]" href={myComputersHref(service)}>
        查看我的电脑
      </a>
    </div>
  );
}

/** 电脑配额已满时提前提示：确认后新电脑会挂不上（已挂的电脑重新登录不受影响）。 */
function QuotaNotice({ service }: { service: URL }) {
  const environments = useQuery({
    queryKey: ["account-environments", service.origin],
    queryFn: ({ signal }) => readAccountEnvironments(service, signal),
    retry: false,
  });
  if (!environments.data) return null;
  const { quota, environments: list } = environments.data;
  if (list.length < quota) return null;
  return (
    <Alert className="text-warning">
      <AlertDescription>
        电脑已达上限（{list.length} / {quota}{" "}
        台）。确认后，新电脑会挂不上；已经挂在账号上的电脑重新登录不受影响。
      </AlertDescription>
    </Alert>
  );
}

function Confirmation({
  service,
  userCode,
  accountName,
}: {
  service: URL;
  userCode: string;
  accountName: string;
}) {
  const review = useQuery({
    queryKey: ["device-review", service.origin, userCode],
    queryFn: async ({ signal }) => {
      const result = await readDeviceReview(service, userCode, signal);
      // 短码已失效或处理过：之后不再回到确认页。
      if (result?.status !== "pending") clearPendingUserCode(service);
      return result;
    },
    retry: false,
    // 读取即认领短码；结果只读一次，不随窗口聚焦重读。
    staleTime: Infinity,
  });
  const decision = useMutation({
    mutationFn: (choice: "approve" | "deny") => decideDevice(service, userCode, choice),
    onSuccess: () => clearPendingUserCode(service),
  });

  if (decision.isSuccess)
    return decision.variables === "approve" ? (
      <Finished service={service} title="已确认">
        回到终端，herdbeat login 会自动完成。
      </Finished>
    ) : (
      <Finished service={service} title="已拒绝">
        这台电脑不会挂到你的账号。
      </Finished>
    );
  if (review.isPending)
    return (
      <div role="status">
        <Skeleton className="h-40 w-full" />
        <span className="sr-only">正在读取短码…</span>
      </div>
    );
  if (review.isError)
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert variant="destructive">
          <AlertDescription>连不上账号服务，请稍后重试。</AlertDescription>
        </Alert>
        <Button type="button" variant="secondary" onClick={() => void review.refetch()}>
          重试
        </Button>
      </div>
    );
  if (review.data?.status !== "pending")
    return (
      <Finished service={service} title={review.data ? "短码已处理" : "短码已失效"}>
        {review.data
          ? "这个短码已经确认或拒绝过。"
          : "短码已过期或无效，请在电脑上重新运行 herdbeat login。"}
      </Finished>
    );
  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-2 text-center">
        <h1 className="m-0 text-[22px] leading-7 font-semibold">确认登录这台电脑</h1>
        <p className="m-0 text-[14px] leading-[21px]">
          运行 herdbeat login 的电脑会挂到 {accountName} 的账号上。先核对终端里显示的短码：
        </p>
      </div>
      <p
        aria-label="短码"
        className="m-0 rounded-container border border-border py-4 text-center font-mono text-[24px] leading-8 font-medium tracking-[0.12em]"
      >
        {formatUserCode(userCode)}
      </p>
      <QuotaNotice service={service} />
      {decision.isError && (
        <Alert variant="destructive">
          <AlertDescription>没有提交成功。短码可能已过期，请刷新后重试。</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        <Button
          type="button"
          variant="primary"
          size="large"
          loading={decision.isPending && decision.variables === "approve"}
          disabled={decision.isPending}
          onClick={() => decision.mutate("approve")}
        >
          确认登录
        </Button>
        <Button
          type="button"
          variant="outline"
          size="large"
          loading={decision.isPending && decision.variables === "deny"}
          disabled={decision.isPending}
          onClick={() => decision.mutate("deny")}
        >
          不是我，拒绝
        </Button>
      </div>
      <p className="m-0 text-[12px] leading-[18px] text-muted-foreground">
        短码和终端里的不一致，或者不是你刚运行的命令，请选择拒绝。
      </p>
    </div>
  );
}

export function DeviceConfirmPage({
  service,
  userCode,
  accountName,
}: {
  service: URL;
  userCode: string;
  accountName: string;
}) {
  return (
    <>
      <AccountHeader service={service} name={accountName} />
      <main data-layout="sign-in" className="flex w-full flex-col">
        <Confirmation service={service} userCode={userCode} accountName={accountName} />
      </main>
    </>
  );
}
