import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
} from "../../ui/index.ts";
import { AppleRevokeError, deleteAccount, StaleSessionError } from "./account-api.ts";
import { accountSessionQuery } from "./account-session.ts";

// 删除账号：没有对应画板，按 WebEnvironments 的列表页风格放在「我的电脑」底部，确认用组件库的 AlertDialog。
// 删号只动云端：电脑上已信任的设备留在环境本机，电脑上会提示「账号已解除」，由用户决定是否撤销。

function consequence(environments: number | undefined) {
  if (environments === undefined) return "账号里的电脑会全部解除链接";
  if (environments === 0) return "账号里还没有电脑";
  return `${environments} 台电脑会解除链接`;
}

export function DeleteAccountSection({
  service,
  name,
  environments,
}: {
  service: URL;
  name: string;
  /** 账号里的电脑数；还没读到时为 undefined。 */
  environments: number | undefined;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const removal = useMutation({
    mutationFn: () => deleteAccount(service),
    onSuccess: async () => {
      client.setQueryData(accountSessionQuery(service).queryKey, null);
      await navigate({ to: "/login", state: { accountNotice: "account-deleted" } });
    },
  });
  return (
    <section
      aria-labelledby="delete-account-title"
      className="flex flex-col items-start gap-2 border-t border-border pt-5"
    >
      <h2 id="delete-account-title" className="m-0 text-body-lg font-semibold text-foreground">
        删除账号
      </h2>
      <p className="m-0 text-body-sm">
        账号里的电脑全部解除链接，登录记录一并删除，无法恢复。电脑上已信任的设备不受影响。
      </p>
      <AlertDialog onOpenChange={(open) => open || removal.reset()}>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="outline" size="small" className="text-destructive">
            删除账号…
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除账号 {name}？</AlertDialogTitle>
            <AlertDialogDescription>
              {consequence(environments)}，之后任何设备都不能再通过这个账号打开它们。
              电脑上已信任的设备仍能访问，电脑会提示「账号已解除」。删除后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {removal.isError && (
            <Alert variant="destructive">
              <AlertDescription>
                {removal.error instanceof StaleSessionError
                  ? "为确认是你本人，请退出后重新登录，再删除账号。"
                  : removal.error instanceof AppleRevokeError
                    ? "暂时无法撤销 Apple 登录授权，账号没有删除，请稍后重试。"
                    : "删除没有成功，请重试。"}
              </AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removal.isPending}>取消</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              loading={removal.isPending}
              onClick={() => removal.mutate()}
            >
              删除账号
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
