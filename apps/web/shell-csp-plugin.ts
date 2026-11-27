import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { Plugin } from "vite";

const INLINE_SCRIPT = /<script(?<attrs>(?:\s[^>]*)?)>(?<body>[\s\S]*?)<\/script>/g;

/**
 * 把 SPA 壳 `index.html` 里 Start 写的内联脚本（路由脱水数据、流边界清理）挪成同源外链文件。
 *
 * 静态站（`public/_headers`）和桌面工作台的 CSP 都是 `script-src 'self'`，不放行内联脚本；
 * 预渲染发生在构建期，没有运行时可签 nonce，所以在 Start 预渲染之后改写产物。
 * 脚本靠 `document.currentScript` 定位自己，外链的经典脚本同样可用。
 *
 * 内联脚本在解析时同步执行，一定早于入口模块；外链后要等下载，`async` 的入口模块可能在排在它后面的
 * 壳脚本（流边界清理会移除自己）执行前就开始水合，水合时多出一个节点。所以同时去掉入口模块的 `async`：
 * 不带 `async` 的模块按 defer 在文档解析完后执行，晚于全部同步脚本，恢复内联时的顺序。
 */
export function externalizeShellScripts(): Plugin {
  return {
    name: "sigo:externalize-shell-scripts",
    apply: "build",
    // Start 在 `enforce: "post"` 插件的 buildApp post 阶段预渲染 index.html；本插件同样 post 且排在它之后。
    enforce: "post",
    buildApp: {
      order: "post",
      async handler(builder) {
        const client = builder.environments["client"];
        if (!client) throw new Error("缺少 client 构建环境。");
        const outDir = resolve(client.config.root, client.config.build.outDir);
        const shellPath = join(outDir, "index.html");
        const html = await readFile(shellPath, "utf8");
        const files = new Map<string, string>();
        const rewritten = html.replaceAll(INLINE_SCRIPT, (tag, attrs = "", body = "") => {
          if (/\ssrc=/.test(attrs) || !body.trim()) return tag;
          const name = `assets/shell-${createHash("sha256").update(body).digest("hex").slice(0, 10)}.js`;
          files.set(name, body);
          return `<script${attrs} src="/${name}"></script>`;
        });
        const ordered = rewritten.replaceAll(
          /<script(?=[^>]*\stype="module")([^>]*?)\sasync(?:="")?([^>]*)>/g,
          "<script$1$2>",
        );
        await Promise.all(
          [...files].map(([name, body]) => writeFile(join(outDir, name), body, "utf8")),
        );
        await writeFile(shellPath, ordered, "utf8");
      },
    },
  };
}
