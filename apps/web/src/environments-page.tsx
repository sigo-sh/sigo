import type { AccountEnvironments } from "@herdbeat/relay/contract";
import { useQuery } from "@tanstack/react-query";

import { readAccountEnvironments } from "./account-api.ts";
import { AccountHeader, LaptopIcon } from "./account-chrome.tsx";
import { DeleteAccountSection } from "./account-deletion.tsx";
import { remoteEnvironmentHref } from "./relay-route.ts";
import { Alert, AlertDescription, Button, cn, Skeleton } from "./ui/index.ts";

// 「我的电脑」：WebEnvironments 画板。在线、延迟和上次在线来自中继：Companion 用环境密钥接入
// EnvironmentRelay 后在线，延迟是 Companion 到中继的往返时间。在线的电脑可以「打开 →」：经中继代签凭据、
// 端到端加密打开它的终端。

type Environment = AccountEnvironments["environments"][0];

/** 状态刷新间隔：Companion 心跳 10 秒上报一次延迟。 */
const STATUS_REFRESH_MS = 10_000;

function day(date: Date) {
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function offlineFor(since: Date, now: number) {
  const minutes = Math.max(0, Math.floor((now - since.getTime()) / 60_000));
  if (minutes < 60) return minutes < 1 ? "离线" : `离线 ${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `离线 ${hours} 小时`;
  return `离线 ${Math.floor(hours / 24)} 天`;
}

function describe(environment: Environment, now: number) {
  if (environment.online)
    return {
      status: environment.latencyMs === null ? "在线" : `在线 · ${environment.latencyMs} ms`,
      meta: `${day(environment.linkedAt)}挂到账号`,
    };
  const { lastSeenAt } = environment;
  return {
    status: lastSeenAt ? offlineFor(lastSeenAt, now) : "离线",
    meta: lastSeenAt
      ? `电脑关机或 Herdbeat 没在运行 · 上次在线 ${day(lastSeenAt)}`
      : `电脑关机或 Herdbeat 没在运行 · ${day(environment.linkedAt)}挂到账号`,
  };
}

function EnvironmentRow({
  service,
  environment,
  now,
}: {
  service: URL;
  environment: Environment;
  now: number;
}) {
  const { status, meta } = describe(environment, now);
  const content = (
    <>
      <span className="grid size-9 flex-none place-items-center rounded-lg bg-fill-2 text-muted-foreground">
        <LaptopIcon size={18} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="truncate text-[14px] font-semibold text-foreground">
            {environment.name}
          </span>
          <span
            aria-hidden="true"
            className={cn(
              "size-[7px] flex-none rounded-full",
              environment.online ? "bg-success" : "border-[1.5px] border-muted-foreground",
            )}
          />
          <span className="text-[12px] text-muted-foreground">{status}</span>
        </span>
        <span className="text-[12px] text-muted-foreground">{meta}</span>
      </span>
    </>
  );
  const row = "flex items-center gap-3.5 px-[18px] py-4";
  return (
    <li
      aria-label={environment.name}
      className={cn(
        "not-first:border-t not-first:border-border",
        !environment.online && "opacity-60",
      )}
    >
      {environment.online ? (
        <a
          href={remoteEnvironmentHref(service, environment.id)}
          className={cn(row, "text-foreground no-underline hover:bg-fill")}
        >
          {content}
          <span className="w-[90px] flex-none text-right text-[12px] text-muted-foreground">
            打开 →
          </span>
        </a>
      ) : (
        <div className={row}>{content}</div>
      )}
    </li>
  );
}

function useAccountEnvironments(service: URL) {
  return useQuery({
    queryKey: ["account-environments", service.origin],
    queryFn: ({ signal }) => readAccountEnvironments(service, signal),
    retry: false,
    refetchInterval: STATUS_REFRESH_MS,
  });
}

function EnvironmentList({ service }: { service: URL }) {
  const environments = useAccountEnvironments(service);
  if (environments.isPending)
    return (
      <div role="status" className="flex flex-col gap-2">
        <Skeleton className="h-[69px] w-full" />
        <span className="sr-only">正在读取电脑…</span>
      </div>
    );
  // 后台刷新失败时保留上一次的列表，只有从未读到时才显示错误。
  if (!environments.data)
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert variant="destructive">
          <AlertDescription>读不到账号里的电脑，请稍后重试。</AlertDescription>
        </Alert>
        <Button type="button" variant="secondary" onClick={() => void environments.refetch()}>
          重试
        </Button>
      </div>
    );
  const { quota, environments: list } = environments.data;
  return (
    <>
      <p className="m-0 -mt-3 text-[12px] leading-[18px] text-muted-foreground">
        电脑 {list.length} / {quota} 台，手机和浏览器不占名额。
      </p>
      {list.length >= quota && (
        <Alert className="text-warning">
          <AlertDescription>
            电脑已达上限（{list.length} / {quota} 台）。新电脑运行 herdbeat login 会挂不上。
          </AlertDescription>
        </Alert>
      )}
      {list.length === 0 ? (
        <section
          aria-label="电脑列表"
          className="rounded-container border border-border px-[18px] py-8 text-center text-muted-foreground"
        >
          还没有电脑挂到这个账号。
        </section>
      ) : (
        <ul
          aria-label="电脑列表"
          className="m-0 flex list-none flex-col overflow-hidden rounded-container border border-border p-0"
        >
          {list.map((environment) => (
            <EnvironmentRow
              key={environment.id}
              service={service}
              environment={environment}
              now={environments.dataUpdatedAt}
            />
          ))}
        </ul>
      )}
    </>
  );
}

export function EnvironmentsPage({ service, name }: { service: URL; name: string }) {
  const environments = useAccountEnvironments(service);
  return (
    <>
      <AccountHeader service={service} name={name} />
      <main data-layout="environments" className="flex flex-col gap-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="m-0 text-[22px] leading-7 font-semibold">我的电脑</h1>
          <p className="m-0">通过中继连接，内容端到端加密，中继看不到终端里的字。</p>
        </div>
        <EnvironmentList service={service} />
        <p className="m-0 text-[12px] leading-[18px]">
          在电脑上装 Herdbeat 并登录 {name}，它会自动出现在这里。没有图形界面的服务器运行{" "}
          <code className="font-mono">herdbeat login</code>。
        </p>
        <DeleteAccountSection
          service={service}
          name={name}
          environments={environments.data?.environments.length}
        />
      </main>
    </>
  );
}
