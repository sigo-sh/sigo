// bundle-stats-plugin.mjs — 包体预算闸（scripts/arch-bundle-budget.mjs，ADR-0331 §6）的数据源。
//
// 只在 `SIGLA_BUNDLE_STATS=1` 的 client 构建里启用：把每个 chunk 的「文件名 → 打进来的模块 id」写到
// `apps/web/.bundle-stats/bundle-stats.json`。它是构建分析产物、不发布，放在 `dist/` 之外：
// `dist/` 整棵受 build:prod-dev-strings 探针扫描，模块 id 里的 dev 组件名（如 DevAutoOnboard）会误报。
// 闸拿它断言交易首屏闭包里没有 bot 线程模块——Vite manifest 只给 chunk 图，看不到 chunk 里装了哪些模块。
import fs from "node:fs";
import path from "node:path";

/** @returns {import("vite").Plugin} */
export function bundleStatsPlugin() {
  return {
    name: "sigla-bundle-stats",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    generateBundle(_options, bundle) {
      /** @type {Record<string, string[]>} */
      const chunks = {};
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== "chunk") continue;
        chunks[fileName] = Object.keys(output.modules).sort();
      }
      const file = path.resolve(this.environment.config.root, ".bundle-stats/bundle-stats.json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify({ chunks })}\n`);
    },
  };
}
