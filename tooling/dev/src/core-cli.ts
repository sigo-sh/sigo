import { devHome, sharedCoreStatus, stopSharedCore } from "./dev-core.ts";
import { listInstances, type DevInstance } from "./instances.ts";

// `pnpm dev:core status | stop`：共享开发 core 的状态与显式停止（SIGO-161）。
// 起它不需要单独命令：第一个 `pnpm dev` 发现它没在跑就会起。

const USAGE = `用法：pnpm dev:core <status | stop>

  status   共享开发 core 是否在运行，以及正在运行的 pnpm dev 实例
  stop     停止共享开发 core（连着它的实例会断开 core，直到下一个 pnpm dev --dev-core 重新起它）`;

const coreKinds = {
  daily: "日常 core",
  shared: "共享开发 core",
  isolated: "隔离 core",
  explicit: "指定 core",
} as const;

function describe(instance: DevInstance): string {
  return `  ${instance.name}（${instance.branch}）  ${instance.page}  pid ${instance.pid}  ${coreKinds[instance.core.kind]}`;
}

const home = devHome();
const command = process.argv.slice(2).find((argument) => argument !== "--");

if (command === "status") {
  const status = await sharedCoreStatus(home);
  console.log(
    status
      ? `共享开发 core 在运行：pid ${status.pid}，hc ${status.version}，${home.socket}`
      : `共享开发 core 没在运行（${home.socket}）。下一个 pnpm dev --dev-core 会起它。`,
  );
  const instances = listInstances(home);
  const shared = instances.filter((instance) => instance.core.kind === "shared");
  const others = instances.filter((instance) => instance.core.kind !== "shared");
  console.log(shared.length ? "连着它的实例：" : "没有实例连着它。");
  for (const instance of shared) console.log(describe(instance));
  if (others.length) {
    console.log("连别的 core 的实例：");
    for (const instance of others) console.log(describe(instance));
  }
} else if (command === "stop") {
  const connected = listInstances(home).filter((instance) => instance.core.kind === "shared");
  if (await stopSharedCore(home)) {
    console.log("共享开发 core 已停止。");
    if (connected.length) {
      console.log("这些实例还在运行，core 断开后需要重新 pnpm dev：");
      for (const instance of connected) console.log(describe(instance));
    }
  } else console.log("共享开发 core 本来就没在运行。");
} else {
  console.error(USAGE);
  process.exitCode = command === undefined || command === "help" ? 0 : 2;
}
