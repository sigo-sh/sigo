#!/usr/bin/env node
// 重生成 apps/mobile 的 expo-router typed routes（.expo/types/router.d.ts）。
//
// 这份声明平时只在 `expo start` 时生成，且 gitignored：新增 / 删除 app/ 路由（常见于合 develop）后，本地旧文件
// 会让 mobile tsc 报假红（TS2345 `"/groups" is not assignable …`），而 CI 全新检出没有这份文件，照样绿。
// mobile 的 check-types / lint task 先跑本脚本（turbo 调度，SIGLA-2502），让本地与 CI 判同一份路由表。
// 输出与 `expo start` 逐字节一致（同一个 @expo/router-server getTypedRoutesDeclarationFile，参数取自 app 配置），
// 不起 Metro，同步写盘，百毫秒级。自测：`--self-test`（root `mobile:typed-routes:self-test`，CI fixtures 自动收）。
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MOBILE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../apps/mobile");

export function regenerateMobileTypedRoutes() {
  const mobileRequire = createRequire(path.join(MOBILE_ROOT, "package.json"));
  const expoRequire = createRequire(mobileRequire.resolve("expo/package.json"));
  const { getConfig } = expoRequire("@expo/config");
  // app.config.ts 读不到 `EXPO_PUBLIC_HL_NETWORK` 即抛（ADR-0303 §2）；这里只读 experiments，按 dev 包的 testnet 变体求值。
  process.env.EXPO_PUBLIC_HL_NETWORK ??= "testnet";
  const { exp } = getConfig(MOBILE_ROOT, { skipSDKVersionRequirement: true });
  if (!exp.experiments?.typedRoutes) return false;

  const cliRequire = createRequire(expoRequire.resolve("@expo/cli/package.json"));
  // expo-router 在 Node 侧靠这个 env 定位路由根（Metro 编译时会被内联掉）。
  process.env.EXPO_ROUTER_APP_ROOT = path.join(MOBILE_ROOT, "app");
  // 不用 typed-routes 的 regenerateDeclarations：它是 1s debounce 的异步写（为 Metro watch 设计），
  // 调用返回时文件还是旧的——紧接着起的 tsc 会读到陈旧声明。直接取同一个生成函数同步写，输出逐字节一致。
  const routerServerRequire = createRequire(cliRequire.resolve("@expo/router-server/package.json"));
  const { getTypedRoutesDeclarationFile } = routerServerRequire(
    "@expo/router-server/build/typed-routes/generate",
  );
  const { requireContext } = routerServerRequire("expo-router/internal/testing");
  const { EXPO_ROUTER_CTX_IGNORE } = routerServerRequire("expo-router/_ctx-shared");
  const context = requireContext(process.env.EXPO_ROUTER_APP_ROOT, true, EXPO_ROUTER_CTX_IGNORE);
  const declaration = getTypedRoutesDeclarationFile(context, exp.extra?.router ?? {});
  if (!declaration) throw new Error("expo-router typed routes 生成为空：路由根定位错误？");
  const typesDirectory = path.join(MOBILE_ROOT, ".expo/types");
  fs.mkdirSync(typesDirectory, { recursive: true });
  fs.writeFileSync(path.join(typesDirectory, "router.d.ts"), declaration);
  return true;
}

/** app/ 下的静态路由（去掉 `(group)` 段与 `/index`；`_layout` / `+xxx` / 动态段 `[id]` 不计）。 */
function staticRoutes() {
  const appRoot = path.join(MOBILE_ROOT, "app");
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (/\.tsx?$/.test(entry.name)) files.push(path.relative(appRoot, absolute));
    }
  };
  walk(appRoot);
  return files
    .map((file) => file.replace(/\.tsx?$/, "").split(path.sep))
    .filter((segments) => !segments.some((s) => /^[_+]/.test(s) || s.includes("[")))
    .map((segments) => {
      const route = segments
        .filter((s) => !/^\(.*\)$/.test(s))
        .join("/")
        .replace(/(^|\/)index$/, "");
      return `/${route}`;
    });
}

// 自测（ADR-0308 §5 收进 CI fixtures）：先把声明换成一份陈旧桩（模拟合 develop 后本地旧文件），
// 重生成后 app/ 的每条静态路由都必须出现在声明里——生成没生效（如路由根定位错）就红。
function runSelfTest() {
  const declaration = path.join(MOBILE_ROOT, ".expo/types/router.d.ts");
  fs.mkdirSync(path.dirname(declaration), { recursive: true });
  fs.writeFileSync(declaration, "/* 陈旧桩：SIGLA-2502 typed routes 自测 */\n");
  if (!regenerateMobileTypedRoutes())
    throw new Error("apps/mobile 未开 typedRoutes，自测前提不成立");
  const content = fs.readFileSync(declaration, "utf8");
  const routes = staticRoutes();
  const missing = routes.filter((route) => !content.includes(`\`${route}\``));
  if (routes.length === 0 || missing.length > 0) {
    throw new Error(
      `mobile typed routes 自测失败：${routes.length} 条静态路由中缺 ${missing.length} 条：${missing.join(", ")}`,
    );
  }
  process.stdout.write(
    `✓ mobile typed routes 自测：陈旧桩被重生成覆盖，${routes.length} 条静态路由齐全\n`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes("--self-test")) {
  runSelfTest();
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const generated = regenerateMobileTypedRoutes();
  process.stdout.write(
    generated ? "✓ mobile typed routes 已重生成\n" : "· mobile 未开 typedRoutes，跳过\n",
  );
}
