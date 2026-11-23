// sentry-metrics.mjs — 渐进部署观察窗的判据取数（ADR-0318 §6，SIG-85）：按 Sentry `release` 拆新旧版本，零依赖、只读。
//
// 凭据：只读 token `SENTRY_RELEASE_READ_TOKEN`（`org:read` + `project:read` + `event:read`），org 取 `SENTRY_ORG`（缺省 sigla）。
//
// release 过滤用后缀通配 `release:*+<发布序号>`，不用全名：Worker 的 release 是 `sigla-<app>@<版本>+<SIGLA_RELEASE>`
//（ADR-0317 §1），实测 Sentry 服务端数据清洗把 `sigla-server@1.0.0` 当邮箱遮成 `[email]`，存下来的是 `[email]+<序号>`，
// 全名过滤 0 命中；序号（GitHub run id）全局唯一，配上 `project:` 足以定位版本。没有 SIGLA_RELEASE 的旧部署（Workers Builds 上的
// mainnet）release 后缀是 `local`。
//
// 三类数（同一观察窗 [since, until]、同一 environment = 网络）：
//   - 关键路径 span：dataset spans，`project:<p> span.name:[…] release:*+<r>`，按 span.name 分组取 count() / failure_rate()；
//   - 请求数：dataset spans，`project:<p> is_transaction:true release:*+<r>` 的 count()（事务 span = 一次入站调用）；
//   - 未处理错误：dataset errors，`project:<p> error.handled:false release:*+<r>` 的 count()；
//   - SLO 告警：issues，`is:unresolved issue.category:metric`，标题以 `[slo] ` 开头（scripts/sentry-alerts.mjs 管的监控器），
//     带 issue id：deploy.mjs 在发布开始时取一次作基线，观察窗只认基线之外新触发的（canary.mjs judgeSloAlerts）。
import { fileURLToPath } from "node:url";

import { main, selfTester } from "./lib.mjs";

const API = "https://sentry.io/api/0";
const RELEASE_TOKEN = /^(\d+|local)$/;

/** release 后缀过滤；只许发布序号或 `local`（拼进查询串，防注入）。 */
export function releaseFilter(release) {
  if (!RELEASE_TOKEN.test(String(release)))
    throw new Error(`release 须为发布序号或 local，实际：${release}`);
  return `release:*+${release}`;
}

export function spanQuery(project, spans, release) {
  return `project:${project} span.name:[${spans.join(",")}] ${releaseFilter(release)}`;
}

export function requestQuery(project, release) {
  return `project:${project} is_transaction:true ${releaseFilter(release)}`;
}

export function errorQuery(project, release) {
  return `project:${project} error.handled:false ${releaseFilter(release)}`;
}

/** Sentry 客户端：注入 fetch 便于 self-test。只发 GET。 */
export function sentryClient({ token, org = "sigla", fetchImpl = fetch }) {
  if (!token) throw new Error("缺 SENTRY_RELEASE_READ_TOKEN（渐进部署判据的只读 token）");
  async function get(pathname, params) {
    const url = new URL(`${API}/organizations/${org}${pathname}`);
    for (const [key, value] of params) url.searchParams.append(key, value);
    const response = await fetchImpl(url, { headers: { authorization: `Bearer ${token}` } });
    const text = await response.text();
    if (!response.ok)
      throw new Error(`Sentry GET ${pathname} → ${response.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
  return {
    /** Discover / Explore 表查询。 */
    events({ dataset, fields, query, environment, since, until }) {
      return get("/events/", [
        ["dataset", dataset],
        ...fields.map((f) => ["field", f]),
        ["query", query],
        ["environment", environment],
        ["start", since.toISOString()],
        ["end", until.toISOString()],
        ["per_page", "100"],
      ]).then((body) => body?.data ?? []);
    },
    /** 未解决的 metric issue（SLO 告警）。 */
    metricIssues({ environment }) {
      return get("/issues/", [
        ["query", "is:unresolved issue.category:metric"],
        ["environment", environment],
        ["statsPeriod", "14d"],
        ["limit", "100"],
      ]);
    },
  };
}

const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** spans 分组结果 → `{ [span]: { count, failureRate } }`，没出现的 span 记 0。 */
export function spanStatsOf(rows, spans) {
  const out = {};
  for (const span of spans) {
    const row = rows.find((r) => r["span.name"] === span);
    out[span] = { count: num(row?.["count()"]), failureRate: num(row?.["failure_rate()"]) };
  }
  return out;
}

export const countOf = (rows) => num(rows[0]?.["count()"]);

/** 未解决 SLO 告警 `{ id, title }`（按标题前缀过滤，只认 sentry-alerts.mjs 管的）。 */
export function firingSlo(issues, titlePrefix) {
  return (issues ?? [])
    .filter((i) => String(i.title ?? "").startsWith(titlePrefix))
    .map((i) => ({ id: String(i.id), title: i.title }));
}

/** 该网当前未解决的 SLO 告警（发布开始时的基线、观察窗每次取数共用）。 */
export async function fetchFiringSlo(client, { network, titlePrefix }) {
  return firingSlo(await client.metricIssues({ environment: network }), titlePrefix);
}

/**
 * 一个观察窗的全部判据数据。
 * @returns {Promise<{ apps: Record<string, { spans: Record<string, { newer: any, older: any }>, errors: { newer: any, older: any } }>, slo: { firing: Array<{ id: string, title: string }> } }>}
 */
export async function collectWindow(
  client,
  { apps, spec, network, newRelease, oldRelease, since, until },
) {
  const window = { environment: network, since, until };
  const result = { apps: {}, slo: { firing: [] } };
  for (const app of apps) {
    const project = spec.projects[app];
    if (!project) throw new Error(`canary.projects 缺 ${app} 的 Sentry 项目`);
    const spans = spec.spanFailure.spans[app] ?? [];
    const side = async (release) => {
      const spanRows = spans.length
        ? await client.events({
            ...window,
            dataset: "spans",
            fields: ["span.name", "count()", "failure_rate()"],
            query: spanQuery(project, spans, release),
          })
        : [];
      const requests = countOf(
        await client.events({
          ...window,
          dataset: "spans",
          fields: ["count()"],
          query: requestQuery(project, release),
        }),
      );
      const errors = countOf(
        await client.events({
          ...window,
          dataset: "errors",
          fields: ["count()"],
          query: errorQuery(project, release),
        }),
      );
      return { spans: spanStatsOf(spanRows, spans), requests, errors };
    };
    const newer = await side(newRelease);
    const older = await side(oldRelease);
    result.apps[app] = {
      spans: Object.fromEntries(
        spans.map((s) => [s, { newer: newer.spans[s], older: older.spans[s] }]),
      ),
      errors: {
        newer: { errors: newer.errors, requests: newer.requests },
        older: { errors: older.errors, requests: older.requests },
      },
    };
  }
  result.slo.firing = await fetchFiringSlo(client, {
    network,
    titlePrefix: spec.sloAlerts.titlePrefix,
  });
  return result;
}

export async function selfTest() {
  const t = selfTester("release/sentry-metrics");
  t.expect("release 后缀通配", releaseFilter("19500000001") === "release:*+19500000001");
  t.expect("旧部署 local 后缀", releaseFilter("local") === "release:*+local");
  t.throws("release 注入挡住", () => releaseFilter("1 OR project:x"));
  t.expect(
    "span 查询串",
    spanQuery("sigla-server", ["trade.sign.builder"], "42") ===
      "project:sigla-server span.name:[trade.sign.builder] release:*+42",
  );
  t.expect(
    "请求查询串",
    requestQuery("sigla-bot", "42") === "project:sigla-bot is_transaction:true release:*+42",
  );
  t.expect(
    "错误查询串",
    errorQuery("sigla-bot", "42") === "project:sigla-bot error.handled:false release:*+42",
  );
  t.expect(
    "span 分组解析，缺的记 0",
    JSON.stringify(
      spanStatsOf([{ "span.name": "a", "count()": 40, "failure_rate()": 0.05 }], ["a", "b"]),
    ) === JSON.stringify({ a: { count: 40, failureRate: 0.05 }, b: { count: 0, failureRate: 0 } }),
  );
  t.expect(
    "SLO 只认 [slo] 前缀，带 issue id",
    JSON.stringify(
      firingSlo(
        [
          { id: 9, title: "[slo] 下单" },
          { id: 10, title: "TypeError" },
        ],
        "[slo] ",
      ),
    ) === JSON.stringify([{ id: "9", title: "[slo] 下单" }]),
  );
  t.throws("缺 token 拒绝", () => sentryClient({ token: "" }));

  // 假 Sentry：按查询串回数，核 collectWindow 的拼装与新旧拆分。
  const seen = [];
  const fakeFetch = async (url) => {
    const q = url.searchParams.get("query");
    seen.push({
      path: url.pathname,
      dataset: url.searchParams.get("dataset"),
      q,
      env: url.searchParams.get("environment"),
      start: url.searchParams.get("start"),
    });
    const isNew = q?.endsWith("+42");
    let body;
    if (url.pathname.endsWith("/issues/"))
      body = [{ id: "77", title: "[slo] 入金 · sigla-web · 1h critical" }];
    else if (q.includes("span.name"))
      body = {
        data: [
          {
            "span.name": "trade.sign.builder",
            "count()": isNew ? 31 : 300,
            "failure_rate()": isNew ? 0.1 : 0.01,
          },
        ],
      };
    else if (q.includes("is_transaction")) body = { data: [{ "count()": isNew ? 250 : 2500 }] };
    else body = { data: [{ "count()": isNew ? 7 : 3 }] };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const client = sentryClient({ token: "x", fetchImpl: fakeFetch });
  const spec = {
    projects: { server: "sigla-server" },
    spanFailure: { spans: { server: ["trade.sign.builder"] } },
    sloAlerts: { titlePrefix: "[slo] " },
  };
  const since = new Date("2026-11-21T00:00:00Z");
  const data = await collectWindow(client, {
    apps: ["server"],
    spec,
    network: "testnet",
    newRelease: "42",
    oldRelease: "41",
    since,
    until: new Date("2026-11-21T00:15:00Z"),
  });
  t.expect("新版 span 取到", data.apps.server.spans["trade.sign.builder"].newer.count === 31);
  t.expect(
    "旧版 span 取到",
    data.apps.server.spans["trade.sign.builder"].older.failureRate === 0.01,
  );
  t.expect(
    "错误 / 请求拆新旧",
    JSON.stringify(data.apps.server.errors) ===
      JSON.stringify({ newer: { errors: 7, requests: 250 }, older: { errors: 3, requests: 2500 } }),
  );
  t.expect("SLO 告警取到（带 id）", data.slo.firing[0]?.id === "77");
  t.expect(
    "环境 = 网络、窗口起点透传",
    seen.every((s) => s.env === "testnet") &&
      seen.filter((s) => s.start).every((s) => s.start === since.toISOString()),
  );
  t.expect(
    "错误查 errors 数据集",
    seen.some((s) => s.dataset === "errors" && s.q.includes("error.handled:false")),
  );
  let threw = false;
  try {
    await sentryClient({
      token: "x",
      fetchImpl: async () => ({ ok: false, status: 401, text: async () => "denied" }),
    }).events({
      dataset: "spans",
      fields: ["count()"],
      query: "",
      environment: "testnet",
      since,
      until: since,
    });
  } catch (error) {
    threw = error.message.includes("401");
  }
  t.expect("HTTP 错误抛出带状态码", threw);
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(async (argv) => {
    if (argv[0] === "--self-test") return selfTest();
    throw new Error(
      "sentry-metrics.mjs 只有 --self-test；取数由 deploy.mjs / canary.mjs --evaluate 调用",
    );
  });
}
