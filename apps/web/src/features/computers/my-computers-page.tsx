import type { AccountEnvironments } from "@sigo/relay/contract";
import { useSuspenseQuery } from "@tanstack/react-query";

import { remoteEnvironmentHref } from "../../relay-route.ts";
import { Alert, AlertDescription, cn } from "../../ui/index.ts";
import { AccountHeader, LaptopIcon } from "../account/account-chrome.tsx";
import { DeleteAccountSection } from "../account/account-deletion.tsx";
import { accountEnvironmentsQuery } from "../account/account-session.ts";

// 「我的电脑」（路由 `/`）：WebEnvironments 画板。列表由路由 loader 预取，读不到时走路由的加载态与错误态；
// 之后每 10 秒刷新一次，后台刷新失败时保留上一次的列表。在线、延迟和上次在线来自中继：Companion 用环境密钥接入
// EnvironmentRelay 后在线，延迟是 Companion 到中继的往返时间。在线的电脑可以「打开 →」：经中继代签凭据、
// 端到端加密打开它的终端。

type Environment = AccountEnvironments["environments"][0];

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
      ? `电脑关机或 Sigo 没在运行 · 上次在线 ${day(lastSeenAt)}`
      : `电脑关机或 Sigo 没在运行 · ${day(environment.linkedAt)}挂到账号`,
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
      <span className="grid size-9 flex-none place-items-center rounded-container bg-fill-2 text-muted-foreground">
        <LaptopIcon size={18} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="truncate text-body-lg font-semibold text-foreground">
            {environment.name}
          </span>
          <span
            aria-hidden="true"
            className={cn(
              "size-1.75 flex-none rounded-full",
              environment.online ? "bg-status-done" : "border border-status-idle",
            )}
          />
          <span className="text-body-sm text-muted-foreground">{status}</span>
        </span>
        <span className="text-body-sm text-muted-foreground">{meta}</span>
      </span>
    </>
  );
  const row = "flex items-center gap-3.5 px-4.5 py-4";
  return (
    <li
      aria-label={environment.name}
      className={cn(
        "not-first:border-t not-first:border-hair",
        !environment.online && "opacity-60",
      )}
    >
      {environment.online ? (
        <a
          href={remoteEnvironmentHref(service, environment.id)}
          className={cn(row, "text-foreground no-underline hover:bg-fill")}
        >
          {content}
          <span className="w-22.5 flex-none text-right text-body-sm text-muted-foreground">
            打开 →
          </span>
        </a>
      ) : (
        <div className={row}>{content}</div>
      )}
    </li>
  );
}

function EnvironmentList({ service }: { service: URL }) {
  const environments = useSuspenseQuery(accountEnvironmentsQuery(service));
  const { quota, environments: list } = environments.data;
  return (
    <>
      <p className="m-0 -mt-3 text-body-sm text-muted-foreground">
        电脑 {list.length} / {quota} 台，手机和浏览器不占名额。
      </p>
      {list.length >= quota && (
        <Alert className="text-status-attention">
          <AlertDescription>
            电脑已达上限（{list.length} / {quota} 台）。新电脑运行 sigo login 会挂不上。
          </AlertDescription>
        </Alert>
      )}
      {list.length === 0 ? (
        <section
          aria-label="电脑列表"
          className="rounded-container border border-border px-4.5 py-8 text-center text-muted-foreground"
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

export function MyComputersPage({ service, name }: { service: URL; name: string }) {
  const environments = useSuspenseQuery(accountEnvironmentsQuery(service));
  return (
    <>
      <AccountHeader service={service} name={name} />
      <main data-layout="environments" className="flex flex-col gap-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="m-0 text-headline font-semibold">我的电脑</h1>
          <p className="m-0">通过中继连接，内容端到端加密，中继看不到终端里的字。</p>
        </div>
        <EnvironmentList service={service} />
        <p className="m-0 text-body-sm">
          在电脑上装 Sigo 并登录 {name}，它会自动出现在这里。没有图形界面的服务器运行{" "}
          <code className="font-mono">sigo login</code>。
        </p>
        <DeleteAccountSection
          service={service}
          name={name}
          environments={environments.data.environments.length}
        />
      </main>
    </>
  );
}
