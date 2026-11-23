/**
 * CSAM 扫描接入（ADR-0252 §8，SIGLA-2147，App Store 1.2 / 法律义务）。
 *
 * 私有 R2 桶不经过 Cloudflare 缓存，官方 CSAM Scanning Tool 只扫经过缓存的公开内容，因此这里接第三方扫描 API：
 * `POST <CSAM_SCANNER_URL>`、`Authorization: Bearer <CSAM_SCANNER_TOKEN>`、body = 图片原始字节，服务回
 * `{ "verdict": "clean" | "match" }`。契约刻意做得最小，换供应商只改这一处。
 *
 * 判定策略：生产未配置 / 扫描失败 → 拒收上传（fail closed）；staging / local 未配置 → 放行以便 QA。
 * 命中（match）→ 路由回 422 并写结构化日志，字节不会落 R2。
 */
import type { Env } from "../bindings";

export type CsamVerdict = "clean" | "match";

export interface CsamScanner {
  readonly scan: (bytes: Uint8Array, mime: string) => Promise<CsamVerdict>;
}

export function createCsamScanner(
  env: Pick<Env, "CSAM_SCANNER_URL" | "CSAM_SCANNER_TOKEN">,
  fetcher: typeof fetch = fetch,
): CsamScanner | null {
  const url = env.CSAM_SCANNER_URL;
  if (url === undefined || url === "") return null;
  const token = env.CSAM_SCANNER_TOKEN;
  return {
    async scan(bytes, mime) {
      const response = await fetcher(url, {
        method: "POST",
        headers: {
          "Content-Type": mime,
          ...(token === undefined || token === "" ? {} : { Authorization: `Bearer ${token}` }),
        },
        body: bytes as unknown as BodyInit,
      });
      if (!response.ok) throw new Error(`csam scanner http ${response.status}`);
      const body = (await response.json().catch(() => null)) as { verdict?: unknown } | null;
      if (body?.verdict === "clean" || body?.verdict === "match") return body.verdict;
      throw new Error("csam scanner returned an unknown verdict");
    },
  };
}

/** 上传路径的 CSAM 闸结论：放行，或拒收（命中 422 `IMAGE_REJECTED` / 不可用 503 `CSAM_SCAN_UNAVAILABLE`）。 */
export type CsamGateOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly status: 422 | 503;
      readonly error: "IMAGE_REJECTED" | "CSAM_SCAN_UNAVAILABLE";
    };

/**
 * 私信与群图片上传共用的 CSAM 闸：生产未配置 / 扫描失败 fail closed；命中写结构化日志（`event` 由调用方给，
 * 不含字节），字节不会落 R2。staging / local 未配置放行。
 */
export async function csamGate(
  env: Pick<Env, "CSAM_SCANNER_URL" | "CSAM_SCANNER_TOKEN" | "SIGLA_ENV">,
  bytes: Uint8Array,
  mime: string,
  matchLog: { readonly event: string } & Record<string, unknown>,
): Promise<CsamGateOutcome> {
  const scanner = createCsamScanner(env);
  if (scanner === null)
    return env.SIGLA_ENV === "production"
      ? { ok: false, status: 503, error: "CSAM_SCAN_UNAVAILABLE" }
      : { ok: true };
  let verdict: CsamVerdict;
  try {
    verdict = await scanner.scan(bytes, mime);
  } catch {
    return { ok: false, status: 503, error: "CSAM_SCAN_UNAVAILABLE" };
  }
  if (verdict === "clean") return { ok: true };
  console.error(JSON.stringify({ ...matchLog, size: bytes.byteLength, mime }));
  return { ok: false, status: 422, error: "IMAGE_REJECTED" };
}
