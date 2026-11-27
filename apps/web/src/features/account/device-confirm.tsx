import { formatUserCode } from "@sigo/accounts/contract";
import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";

import { Alert, AlertDescription, Button } from "../../ui/index.ts";
import { decideDevice } from "./account-api.ts";
import { AccountHeader } from "./account-chrome.tsx";
import {
  accountEnvironmentsQuery,
  accountSessionQuery,
  deviceReviewQuery,
} from "./account-session.ts";
import { MissingService } from "./account-states.tsx";
import { selectedService } from "./service-choice.ts";

// `sigo login` 的确认页（路由 `/device?user_code=`）：用户核对终端里的短码后批准或拒绝。没有专门画板，
// 沿用 WebPair 的窄栏布局与 WebEnvironments 的顶栏（设计稿 README「连接与账号」）。

function Finished({ title, children }: { title: string; children: string }) {
  return (
    <div className="flex flex-col gap-4 text-center">
      <h1 className="m-0 text-headline font-semibold">{title}</h1>
      <p className="m-0 text-body-lg">{children}</p>
      <Link className="text-body" to="/">
        查看我的电脑
      </Link>
    </div>
  );
}

/** 电脑配额已满时提前提示：确认后新电脑会挂不上（已挂的电脑重新登录不受影响）。读不到时不提示。 */
function QuotaNotice({ service }: { service: URL }) {
  const environments = useQuery(accountEnvironmentsQuery(service));
  if (!environments.data) return null;
  const { quota, environments: list } = environments.data;
  if (list.length < quota) return null;
  return (
    <Alert className="text-status-attention">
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
  const review = useSuspenseQuery(deviceReviewQuery(service, userCode));
  const decision = useMutation({
    mutationFn: (choice: "approve" | "deny") => decideDevice(service, userCode, choice),
  });

  if (decision.isSuccess)
    return decision.variables === "approve" ? (
      <Finished title="已确认">回到终端，sigo login 会自动完成。</Finished>
    ) : (
      <Finished title="已拒绝">这台电脑不会挂到你的账号。</Finished>
    );
  if (review.data?.status !== "pending")
    return (
      <Finished title={review.data ? "短码已处理" : "短码已失效"}>
        {review.data
          ? "这个短码已经确认或拒绝过。"
          : "短码已过期或无效，请在电脑上重新运行 sigo login。"}
      </Finished>
    );
  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-2 text-center">
        <h1 className="m-0 text-headline font-semibold">确认登录这台电脑</h1>
        <p className="m-0 text-body-lg">
          运行 sigo login 的电脑会挂到 {accountName} 的账号上。先核对终端里显示的短码：
        </p>
      </div>
      <p
        aria-label="短码"
        className="m-0 rounded-container border border-border py-4 text-center font-mono text-display-sm font-medium tracking-[0.12em]"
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
      <p className="m-0 text-body-sm text-muted-foreground">
        短码和终端里的不一致，或者不是你刚运行的命令，请选择拒绝。
      </p>
    </div>
  );
}

function DeviceConfirmPage({
  service,
  userCode,
  accountName,
}: {
  service: URL;
  /** 地址里没有或格式不对的短码为 undefined：直接说明短码无效。 */
  userCode: string | undefined;
  accountName: string;
}) {
  return (
    <>
      <AccountHeader service={service} name={accountName} />
      <main data-layout="sign-in" className="flex w-full flex-col">
        {userCode ? (
          <Confirmation service={service} userCode={userCode} accountName={accountName} />
        ) : (
          <Finished title="短码已失效">短码已过期或无效，请在电脑上重新运行 sigo login。</Finished>
        )}
      </main>
    </>
  );
}

const route = getRouteApi("/device");

/** `/device` 路由的页面：守卫已确认登录，短码由路由 search 校验后给出。 */
export function DeviceRoutePage() {
  const search = route.useSearch();
  const service = selectedService(search);
  const userCode = search.user_code;
  if (!service) return <MissingService />;
  return <SignedInDevicePage service={service} userCode={userCode} />;
}

function SignedInDevicePage({ service, userCode }: { service: URL; userCode: string | undefined }) {
  const session = useSuspenseQuery(accountSessionQuery(service)).data;
  // 退出登录后跳去登录页之前的一瞬，会话已经清空。
  if (!session) return null;
  return (
    <DeviceConfirmPage service={service} userCode={userCode} accountName={session.user.name} />
  );
}
