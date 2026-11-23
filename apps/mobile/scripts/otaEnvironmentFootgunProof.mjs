#!/usr/bin/env node
/* eslint-disable no-console -- Node 发布脚本，console 即输出手段 */
/**
 * SIGLA-669：`--environment` footgun 的仓内护栏 + 反证命令清单。
 *
 * AC 要求：故意漏 `--environment` 推一次到非生产 channel，证明 EXPO_PUBLIC_* 内联成 undefined。
 * 本环境若无 EAS 凭证 / 不能真实 `eas update`，不伪造那次推送——改为：
 * 1) 断言发布入口在缺 `--environment` 时硬失败（自动化护栏，可 CI）
 * 2) 打印必须由人手带凭证跑的反证命令（residual）
 *
 * 真人反证（非生产 channel）：
 *   cd apps/mobile
 *   # 故意漏 --environment（禁止经 ota:update 入口）
 *   pnpm exec eas update --channel preview -m "SIGLA-669 anti-proof: omit --environment" --non-interactive
 *   # 然后在 EAS 面板下载该 update 的 bundle，或本机：
 *   #   EXPO_PUBLIC_HL_NETWORK=  pnpm exec expo export --platform ios --output-dir /tmp/sigla-ota-antiproof --clear
 *   #   grep -aoE 'EXPO_PUBLIC_HL_NETWORK[^,]{0,40}' /tmp/sigla-ota-antiproof/_expo/static/js/ios/*.hbc
 *   # 期望：内联值为空 / undefined，App 启动 parseHlNetwork 即抛（fail-fast，SIGLA-712）
 */
import { pathToFileURL } from "node:url";

import { parseEasUpdateArgs, resolveEasUpdateArgv } from "./otaUpdateArgs.mjs";

/**
 * 模拟「漏 --environment」——发布入口必须拒绝。
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function assertMissingEnvironmentRejected() {
  const parsed = parseEasUpdateArgs(["--channel", "preview", "-m", "anti-proof"]);
  const resolved = resolveEasUpdateArgv(parsed);
  if (resolved.ok) {
    return {
      ok: false,
      error: "护栏失效：漏 --environment 时 resolveEasUpdateArgv 不应返回 ok",
    };
  }
  if (!resolved.error.includes("--environment")) {
    return {
      ok: false,
      error: `护栏报错未点名 --environment：${resolved.error}`,
    };
  }
  return { ok: true };
}

function main() {
  const guard = assertMissingEnvironmentRejected();
  if (!guard.ok) {
    console.error(`✗ ${guard.error}`);
    process.exit(1);
  }
  console.log("✓ 护栏实证：漏 --environment → resolveEasUpdateArgv 拒绝推送");
  console.log("");
  console.log("── residual：真人反证命令（需 EAS 凭证，推非生产 channel）──");
  console.log(
    '  pnpm exec eas update --channel preview -m "SIGLA-669 anti-proof: omit --environment" --non-interactive',
  );
  console.log(
    "  # 期望：产物里 EXPO_PUBLIC_* 为 undefined；切勿对 production 跑。详见本文件头注释。",
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
/* eslint-enable no-console -- 配对文件头 disable */
