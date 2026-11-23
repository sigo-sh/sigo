// deployments.mjs — 上线记录 = GitHub Deployments（ADR-0318 §1）。
//
// environment = testnet / mainnet；payload = `{ release, sha, network, workers: { <app>: { worker, versionId } },
//   d1: { "<app>/<binding>": { code, contracts } } }`（d1 = 迁移级别，手动回退的越过 contract 闸用，migrate.mjs migrationLevels）。
// 「当前线上版本」一律读最近一条 state = success 的 Deployment。成功 / 失败各记一条，status 带 run 链接。
import { ghApi, runUrl } from "./lib.mjs";

/** 最近一条成功的 Deployment；没有回 null。 */
export async function latestSuccess(environment, { scan = 30 } = {}) {
  const list = await ghApi(`/deployments?environment=${environment}&per_page=${scan}`);
  for (const deployment of list ?? []) {
    const statuses = await ghApi(`/deployments/${deployment.id}/statuses?per_page=1`);
    if (statuses?.[0]?.state === "success") {
      const payload =
        typeof deployment.payload === "string"
          ? JSON.parse(deployment.payload || "{}")
          : deployment.payload;
      return { id: deployment.id, sha: deployment.sha, payload, createdAt: deployment.created_at };
    }
  }
  return null;
}

/** 记一条 Deployment + 终态 status（success / failure）。返回 Deployment id。 */
export async function recordDeployment({
  environment,
  sha,
  payload,
  state,
  description,
  environmentUrl,
}) {
  const deployment = await ghApi("/deployments", {
    method: "POST",
    body: {
      ref: sha,
      environment,
      payload,
      description: description.slice(0, 140),
      auto_merge: false,
      required_contexts: [],
      transient_environment: false,
      production_environment: environment === "mainnet",
    },
  });
  await ghApi(`/deployments/${deployment.id}/statuses`, {
    method: "POST",
    body: {
      state,
      log_url: runUrl(),
      environment_url: environmentUrl,
      description: description.slice(0, 140),
      auto_inactive: true,
    },
  });
  return deployment.id;
}

// release.yml 两网共用（network 是 dispatch 输入，run 列表分不出网）：testnet 对账会因进行中的 mainnet 发布多跳一次，保守无害。
// deploy-mainnet.yml 是 mainnet 旧部署门，release.yml mainnet 首发走通后删（SIG-85 mainnet 待办）。
const RELEASE_WORKFLOWS = {
  testnet: ["release.yml"],
  mainnet: ["release.yml", "deploy-mainnet.yml"],
};
const LIVE_RUN_STATUSES = ["in_progress", "queued", "waiting", "pending", "requested"];

/**
 * 该网当前有无进行中的发布 run（运行中 / 排队 / 等待）。发布一轮约 20 分钟，Deployment 只在终态才记，
 * 所以「发布进行中」只能从 workflow run 看；漂移对账据此跳过，不靠拉长复核窗口（SIG-74）。
 * @returns {Promise<Array<{ id: number, status: string, url: string, sha: string }>>}
 */
export async function inflightReleases(network) {
  const runs = [];
  for (const file of RELEASE_WORKFLOWS[network]) {
    for (const status of LIVE_RUN_STATUSES) {
      const page = await ghApi(`/actions/workflows/${file}/runs?status=${status}&per_page=20`);
      for (const run of page?.workflow_runs ?? [])
        runs.push({ id: run.id, status: run.status, url: run.html_url, sha: run.head_sha });
    }
  }
  return runs;
}
