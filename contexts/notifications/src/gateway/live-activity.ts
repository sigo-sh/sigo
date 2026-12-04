import { environmentLinks } from "@sigo/relay/schema";
import { and, eq, gt, isNotNull, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";

import {
  LIVE_ACTIVITY_ATTRIBUTES_TYPE,
  liveActivityInstallationSchema,
  liveActivityReportSchema,
  type LiveActivityRegistered,
  type LiveActivityState,
} from "../contract.ts";
import type { ApnsClient } from "./apns.ts";
import { failure, json, parse } from "./expo.ts";
import type { PushGatewayDatabase } from "./handler.ts";
import {
  liveActivityInstallations,
  liveActivityReports,
  pushCredentialReports,
  pushCredentials,
  pushInstallations,
} from "./schema.ts";

// 锁屏实时活动（ADR-0007）：每个账号一个，汇总所有电脑。环境上报计数和按安装密封的最前一条，
// 手机登记 push-to-start 与更新 token；网关按账号汇总，决定启动、更新或结束，直连 APNs。
// 网关和 APNs 只看得到计数与密文。登录自建服务的手机没有官方账号，实时活动按安装汇总它的推送凭据上报（SIGO-83）。

/** 超过这个时间没刷新的电脑上报不计入（Companion 意外退出时不让计数一直挂着）。 */
export const LIVE_ACTIVITY_REPORT_TTL_MS: number = 30 * 60 * 1000;
/** 等你处理和进行中都归零这么久后结束实时活动。 */
export const LIVE_ACTIVITY_IDLE_END_MS: number = 30 * 60 * 1000;
/** 系统让实时活动最多活跃 8 小时；之后要等新请求再 push-to-start。 */
export const LIVE_ACTIVITY_MAX_MS: number = 8 * 60 * 60 * 1000;
/**
 * start / update 带的 stale-date：这么久没有新内容，系统把实时活动标成过期。上报 TTL 之后网关已不再
 * 计入这台电脑、再归零这么久就会结束；App 没上报更新 token 时网关发不了 end，靠它不让旧计数一直当真。
 */
export const LIVE_ACTIVITY_STALE_MS: number =
  LIVE_ACTIVITY_REPORT_TTL_MS + LIVE_ACTIVITY_IDLE_END_MS;
/** 过期上报的清理线：远超 TTL，只为不留垃圾行。 */
const REPORT_RETENTION_MS = 24 * 60 * 60 * 1000;
/** 上报与安装登记的请求体上限。 */
export const MAX_LIVE_ACTIVITY_BODY = 8192;

export interface LiveActivityGatewayOptions {
  db: PushGatewayDatabase;
  /** 没配 APNs key 时为 undefined：照常记账，不发推送。 */
  apns: ApnsClient | undefined;
  now?: () => number;
}

type InstallationRow = typeof liveActivityInstallations.$inferSelect;

interface Summary {
  computers: number;
  waiting: number;
  working: number;
  doneToday: number;
  /** 最前一条：哪台电脑、何时进入等你处理，以及按安装号密封的密文。 */
  front: { key: string; sealed: Record<string, string> } | null;
}

const sealedSchema = z.record(z.string(), z.string());
const sentWaitingSchema = z.object({ waiting: z.number() });

const reportColumns = {
  waiting: liveActivityReports.waiting,
  working: liveActivityReports.working,
  doneToday: liveActivityReports.doneToday,
  frontSince: liveActivityReports.frontSince,
  frontSealed: liveActivityReports.frontSealed,
};

type ReportRow = { source: string } & {
  [K in keyof typeof reportColumns]: (typeof liveActivityReports.$inferSelect)[K];
};

/** 账号下每台电脑（经 EnvironmentLink）此刻有效的上报。 */
function accountReports(
  db: PushGatewayDatabase,
  accountId: string,
  now: number,
): Promise<ReportRow[]> {
  return db
    .select({ source: liveActivityReports.environmentId, ...reportColumns })
    .from(liveActivityReports)
    .innerJoin(
      environmentLinks,
      eq(environmentLinks.environmentId, liveActivityReports.environmentId),
    )
    .where(
      and(
        eq(environmentLinks.accountId, accountId),
        gt(liveActivityReports.reportedAt, new Date(now - LIVE_ACTIVITY_REPORT_TTL_MS)),
      ),
    );
}

/** 一台安装的每份推送凭据（每台自建服务的电脑）此刻有效的上报。 */
function installationReports(
  db: PushGatewayDatabase,
  installation: string,
  now: number,
): Promise<ReportRow[]> {
  return db
    .select({
      source: pushCredentialReports.registration,
      waiting: pushCredentialReports.waiting,
      working: pushCredentialReports.working,
      doneToday: pushCredentialReports.doneToday,
      frontSince: pushCredentialReports.frontSince,
      frontSealed: pushCredentialReports.frontSealed,
    })
    .from(pushCredentialReports)
    .innerJoin(
      pushCredentials,
      eq(pushCredentials.registration, pushCredentialReports.registration),
    )
    .where(
      and(
        eq(pushCredentials.installation, installation),
        gt(pushCredentialReports.reportedAt, new Date(now - LIVE_ACTIVITY_REPORT_TTL_MS)),
      ),
    );
}

function summarize(reports: ReportRow[]): Summary {
  const summary: Summary = { computers: 0, waiting: 0, working: 0, doneToday: 0, front: null };
  let frontSince = -1;
  for (const report of reports) {
    summary.computers += 1;
    summary.waiting += report.waiting;
    summary.working += report.working;
    summary.doneToday += report.doneToday;
    // Inbox 里等你处理按进入时间由新到旧排，最前一条是最新的那条。
    if (report.frontSince !== null && report.frontSealed && report.frontSince > frontSince) {
      const sealed = sealedSchema.safeParse(JSON.parse(report.frontSealed));
      if (!sealed.success) continue;
      frontSince = report.frontSince;
      summary.front = { key: `${report.source}\n${report.frontSince}`, sealed: sealed.data };
    }
  }
  return summary;
}

/** 上报请求体换成要写进上报表的一行；不合法时 undefined。 */
export function readLiveActivityReport(
  body: string,
  now: number,
):
  | Pick<
      typeof liveActivityReports.$inferInsert,
      "waiting" | "working" | "doneToday" | "frontSince" | "frontSealed" | "reportedAt"
    >
  | undefined {
  const report = parse(liveActivityReportSchema, body);
  if (!report) return;
  return {
    ...report.counts,
    frontSince: report.front?.since ?? null,
    frontSealed: report.front ? JSON.stringify(report.front.sealed) : null,
    reportedAt: new Date(now),
  };
}

function stateFor(summary: Summary, installation: string): LiveActivityState {
  return {
    computers: summary.computers,
    waiting: summary.waiting,
    working: summary.working,
    doneToday: summary.doneToday,
    front: summary.front?.sealed[installation] ?? null,
  };
}

type Push =
  | { kind: "start"; token: string; priority: 10; payload: object }
  | { kind: "update" | "end"; token: string; priority: 5 | 10; payload: object };

interface Plan {
  push: Push | undefined;
  /** 推送成功（或无需推送）后写回的字段。 */
  next: Partial<PlanFields>;
}

type PlanFields = Pick<
  InstallationRow,
  "startedAt" | "activityToken" | "sentState" | "frontSeen" | "waitingSeen" | "zeroSince"
>;

/**
 * 一台安装这一刻该做什么：
 * - 没有进行中的实时活动、出现新的等你处理（最前一条换了或数量变多）时用 push-to-start 启动；
 * - 进行中时 content-state 变了就更新：等你处理（数量或最前一条）变了用 priority 10，其余用 5；
 * - 等你处理和进行中都归零 30 分钟后结束；系统 8 小时到期后视为已结束，等下一个新请求。
 */
export function planLiveActivity(row: InstallationRow, summary: Summary, now: number): Plan {
  const state = stateFor(summary, row.installation);
  const frontKey = summary.front?.key ?? null;
  const idle = state.waiting === 0 && state.working === 0;
  const zeroSince = idle ? (row.zeroSince ?? new Date(now)) : null;
  const seen = { frontSeen: frontKey, waitingSeen: state.waiting, zeroSince };
  const started = row.startedAt?.getTime();
  const active = started !== undefined && now < started + LIVE_ACTIVITY_MAX_MS;
  const timestamp = Math.floor(now / 1000);
  const staleDate = timestamp + LIVE_ACTIVITY_STALE_MS / 1000;

  if (!active) {
    // 没有进行中的实时活动时不计归零时间，免得定时清扫一直重算这个账号。
    Object.assign(seen, { zeroSince: null });
    const ended = { startedAt: null, activityToken: null, sentState: null };
    const fresh =
      state.waiting > 0 && (frontKey !== row.frontSeen || state.waiting > row.waitingSeen);
    if (!fresh || !row.startToken) return { push: undefined, next: { ...ended, ...seen } };
    return {
      push: {
        kind: "start",
        token: row.startToken,
        priority: 10,
        payload: {
          aps: {
            timestamp,
            event: "start",
            "content-state": state,
            "stale-date": staleDate,
            "attributes-type": LIVE_ACTIVITY_ATTRIBUTES_TYPE,
            attributes: { installation: row.installation },
            // push-to-start requires an alert or APNs accepts it without starting; copy carries only counts.
            alert: {
              title: "Sigo",
              body: state.waiting === 1 ? "1 item needs you" : `${state.waiting} items need you`,
            },
            "input-push-token": 1,
          },
        },
      },
      next: {
        startedAt: new Date(now),
        activityToken: null,
        sentState: JSON.stringify(state),
        ...seen,
      },
    };
  }

  if (zeroSince && now - zeroSince.getTime() >= LIVE_ACTIVITY_IDLE_END_MS) {
    const ended = { startedAt: null, activityToken: null, sentState: null, ...seen };
    if (!row.activityToken) return { push: undefined, next: ended };
    return {
      push: {
        kind: "end",
        token: row.activityToken,
        priority: 5,
        payload: {
          aps: { timestamp, event: "end", "content-state": state, "dismissal-date": timestamp },
        },
      },
      next: ended,
    };
  }

  const encoded = JSON.stringify(state);
  if (!row.activityToken || encoded === row.sentState) return { push: undefined, next: seen };
  const previous = row.sentState
    ? sentWaitingSchema.safeParse(JSON.parse(row.sentState)).data
    : undefined;
  const waitingChanged = previous?.waiting !== state.waiting || frontKey !== row.frontSeen;
  return {
    push: {
      kind: "update",
      token: row.activityToken,
      priority: waitingChanged ? 10 : 5,
      payload: {
        aps: { timestamp, event: "update", "content-state": state, "stale-date": staleDate },
      },
    },
    next: { sentState: encoded, ...seen },
  };
}

/** 重新算一个账号的实时活动，并给每台安装发该发的推送。 */
export async function refreshLiveActivities(
  accountId: string,
  options: LiveActivityGatewayOptions,
): Promise<void> {
  const now = options.now?.() ?? Date.now();
  const rows = await options.db
    .select()
    .from(liveActivityInstallations)
    .where(eq(liveActivityInstallations.accountId, accountId));
  if (!rows.length) return;
  await pushPlans(rows, summarize(await accountReports(options.db, accountId, now)), options, now);
}

/** 重新算一台没有官方账号（登录自建服务）的安装的实时活动：计数来自它的推送凭据上报。 */
export async function refreshInstallationLiveActivity(
  installation: string,
  options: LiveActivityGatewayOptions,
): Promise<void> {
  const now = options.now?.() ?? Date.now();
  const rows = await options.db
    .select()
    .from(liveActivityInstallations)
    .where(
      and(
        eq(liveActivityInstallations.installation, installation),
        isNull(liveActivityInstallations.accountId),
      ),
    );
  if (!rows.length) return;
  const reports = await installationReports(options.db, installation, now);
  await pushPlans(rows, summarize(reports), options, now);
}

async function pushPlans(
  rows: InstallationRow[],
  summary: Summary,
  options: LiveActivityGatewayOptions,
  now: number,
) {
  const { db, apns } = options;
  for (const row of rows) {
    const plan = planLiveActivity(row, summary, now);
    let next: Partial<InstallationRow> = plan.next;
    if (plan.push && apns) {
      let result;
      try {
        result = await apns.sendLiveActivity(
          {
            environment: row.apnsEnvironment === "production" ? "production" : "sandbox",
            token: plan.push.token,
            priority: plan.push.priority,
            payload: plan.push.payload,
          },
          now,
        );
      } catch {
        // APNs 暂时连不上：不写回，下次上报或定时清扫时重算重发。
        continue;
      }
      if (!result.ok) {
        // token 失效：push-to-start 的等手机重新登记，更新 token 的视为实时活动已结束。
        if (plan.push.kind === "start") next = result.gone ? { startToken: null } : {};
        else next = result.gone ? { startedAt: null, activityToken: null, sentState: null } : {};
      }
    } else if (plan.push) {
      // 没配 APNs：只记看到的计数，不假装已经启动或更新。
      next = { frontSeen: plan.next.frontSeen ?? null, waitingSeen: plan.next.waitingSeen ?? 0 };
    }
    if (!Object.keys(next).length) continue;
    await db
      .update(liveActivityInstallations)
      .set({ ...next, updatedAt: new Date(now) })
      .where(eq(liveActivityInstallations.installation, row.installation));
  }
}

/** 已验签的环境 `PUT` / `DELETE live-activity`：记下或删掉这台电脑的上报，再重算它所在的账号。 */
export async function handleLiveActivityReport(
  request: Request,
  environmentId: string,
  accountId: string,
  body: string,
  options: LiveActivityGatewayOptions,
): Promise<Response> {
  const { db } = options;
  const now = options.now?.() ?? Date.now();
  if (request.method === "DELETE") {
    await db
      .delete(liveActivityReports)
      .where(eq(liveActivityReports.environmentId, environmentId));
  } else if (request.method === "PUT") {
    const row = readLiveActivityReport(body, now);
    if (!row) return failure("invalid_request", 400);
    await db
      .insert(liveActivityReports)
      .values({ environmentId, ...row })
      .onConflictDoUpdate({ target: liveActivityReports.environmentId, set: row });
  } else return new Response(null, { status: 405 });
  await refreshLiveActivities(accountId, options);
  return json({ reported: true });
}

/**
 * 手机 `PUT` / `DELETE` 一台安装：`accountId` 是账号会话认出的账号；登录自建服务的手机用安装密钥证明身份，
 * `accountId` 为 null。同一安装换了账号（或在官方与自建之间切换）时，旧的实时活动状态作废。
 * 新的更新 token 意味着新的实时活动：清掉上次发出的状态，马上补发一次当前计数。
 * `PUT` 的回应带 `active`：网关这边实时活动已结束或计数已归零时为 false，App 回到前台时据此在本地结束。
 */
export async function handleLiveActivityInstallation(
  request: Request,
  accountId: string | null,
  installation: string,
  body: string,
  options: LiveActivityGatewayOptions,
): Promise<Response> {
  const { db } = options;
  const now = options.now?.() ?? Date.now();
  const owned = eq(liveActivityInstallations.installation, installation);
  const [existing] = await db.select().from(liveActivityInstallations).where(owned).limit(1);
  const mine = existing?.accountId === accountId ? existing : undefined;
  if (request.method === "DELETE") {
    if (mine) await db.delete(liveActivityInstallations).where(owned);
    return json({ revoked: true });
  }
  if (request.method !== "PUT") return new Response(null, { status: 405 });
  const registration = parse(liveActivityInstallationSchema, body);
  if (!registration) return failure("invalid_request", 400);

  const base = {
    accountId,
    apnsEnvironment: registration.apnsEnvironment,
    startToken: registration.startToken ?? mine?.startToken ?? null,
    activityToken: mine?.activityToken ?? null,
    startedAt: mine?.startedAt ?? null,
    sentState: mine?.sentState ?? null,
    frontSeen: mine?.frontSeen ?? null,
    waitingSeen: mine?.waitingSeen ?? 0,
    zeroSince: mine?.zeroSince ?? null,
    updatedAt: new Date(now),
  };
  if (registration.activity === null) {
    Object.assign(base, { activityToken: null, startedAt: null, sentState: null });
  } else if (registration.activity && registration.activity.token !== base.activityToken) {
    Object.assign(base, {
      activityToken: registration.activity.token,
      startedAt: base.startedAt ?? new Date(now),
      sentState: null,
    });
  }
  await db
    .insert(liveActivityInstallations)
    .values({ installation, ...base })
    .onConflictDoUpdate({ target: liveActivityInstallations.installation, set: base });
  if (accountId === null) await refreshInstallationLiveActivity(installation, options);
  else await refreshLiveActivities(accountId, options);
  const [current] = await db
    .select({
      startedAt: liveActivityInstallations.startedAt,
      zeroSince: liveActivityInstallations.zeroSince,
    })
    .from(liveActivityInstallations)
    .where(owned)
    .limit(1);
  const registered: LiveActivityRegistered = {
    registered: true,
    active: current?.startedAt != null && current.zeroSince === null,
  };
  return json(registered);
}

/**
 * 定时清扫：归零计时、8 小时到期、过期上报都不会自己产生请求，由 Worker 的定时任务每几分钟重算一次
 * 有进行中实时活动或正在归零计时的账号，并清理早已过期的上报。
 */
export async function sweepLiveActivities(options: LiveActivityGatewayOptions): Promise<void> {
  const { db } = options;
  const now = options.now?.() ?? Date.now();
  const stale = new Date(now - REPORT_RETENTION_MS);
  await db.delete(liveActivityReports).where(lt(liveActivityReports.reportedAt, stale));
  await db.delete(pushCredentialReports).where(lt(pushCredentialReports.reportedAt, stale));
  const pending = await db
    .select({
      installation: liveActivityInstallations.installation,
      accountId: liveActivityInstallations.accountId,
    })
    .from(liveActivityInstallations)
    .where(
      or(
        isNotNull(liveActivityInstallations.startedAt),
        isNotNull(liveActivityInstallations.zeroSince),
      ),
    );
  const accounts = new Set<string>();
  for (const { installation, accountId } of pending) {
    if (accountId === null) await refreshInstallationLiveActivity(installation, options);
    else accounts.add(accountId);
  }
  for (const accountId of accounts) await refreshLiveActivities(accountId, options);
}

/** 账号删除时：删掉它的所有安装。电脑上报随 EnvironmentLink 级联删除。 */
export async function forgetLiveActivityAccount(
  db: PushGatewayDatabase,
  accountId: string,
): Promise<void> {
  await db
    .delete(liveActivityInstallations)
    .where(eq(liveActivityInstallations.accountId, accountId));
}

/**
 * App 退出（或换了安装密钥）时删掉一台推送安装：凭据、经凭据的转发记录和上报随之级联删除，
 * 没有官方账号的实时活动安装一并删掉。
 */
export async function forgetPushInstallation(
  db: PushGatewayDatabase,
  installation: string,
): Promise<void> {
  await db.batch([
    db.delete(pushInstallations).where(eq(pushInstallations.installation, installation)),
    db
      .delete(liveActivityInstallations)
      .where(
        and(
          eq(liveActivityInstallations.installation, installation),
          isNull(liveActivityInstallations.accountId),
        ),
      ),
  ]);
}
