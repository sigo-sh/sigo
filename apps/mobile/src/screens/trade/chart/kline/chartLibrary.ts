// K 线图表资产管线（M0）：把打包的 TradingView Charting Library zip 首启解压进 app 沙箱，
// 之后 WebView 以 file:// 加载（见 .scratch/mobile-chart-kline/PRD.md + FINDINGS.md）。
// 解压幂等：按版本命名目录 + `.ready` 标记文件，命中即跳过；vendor 更新时 bump ASSET_VERSION。
import { Asset } from "expo-asset";
import { Directory, File, Paths } from "expo-file-system";
import { unzipSync } from "fflate";

// 内容版本 = TradingView CL vendor 版本；vendor/zip 变更时 bump 触发重解压。
const ASSET_VERSION = "v27.004";
const DIR_NAME = `chart-library-${ASSET_VERSION}`;

// eslint-disable-next-line @typescript-eslint/no-require-imports -- RN 资产按约定 require（metro assetExts 已加 zip）
const ZIP_MODULE = require("../../../../../assets/chart/chart-library.zip") as number;
// datafeed 浏览器 bundle（esbuild 产物）：非版本锁定，每次挂载写进沙箱，改 datafeed 源重 build+reload 即生效。
// eslint-disable-next-line @typescript-eslint/no-require-imports -- 同上，metro assetExts 已加 jsbundle
const DATAFEED_MODULE = require("../../../../../assets/chart/datafeed.jsbundle") as number;

let extractPromise: Promise<Directory> | null = null;

/** 确保图表库资产已解压到沙箱，返回其目录（幂等，进程内单飞）。 */
export function ensureChartLibrary(): Promise<Directory> {
  extractPromise ??= extract();
  return extractPromise;
}

async function extract(): Promise<Directory> {
  const base = new Directory(Paths.document, DIR_NAME);
  const marker = new File(base, ".ready");
  if (base.exists && marker.exists) return base; // 命中缓存

  if (base.exists) base.delete(); // 不完整/旧残留 → 清掉重来
  base.create({ intermediates: true });

  // 1) 拿打包 zip 的字节（dev 从 metro 下载缓存，release 为内嵌资产）
  const asset = Asset.fromModule(ZIP_MODULE);
  await asset.downloadAsync();
  const zipBytes = await new File(asset.localUri ?? asset.uri).bytes();

  // 2) 解压（纯 JS，Hermes 可跑）
  const files = unzipSync(zipBytes);

  // 3) 先建全部子目录，再逐文件写字节（写入收 Uint8Array，免 base64）。
  //    SDK 58 起 `write()` 改异步；这里用 `writeSync` 保持旧的同步语义：数百个 vendor 文件逐个 await
  //    异步写会把首次解压拉长，且 `.ready` 标记必须在全部文件落盘之后才写。
  const dirs = new Set<string>();
  for (const path of Object.keys(files)) {
    const slash = path.lastIndexOf("/");
    if (slash > 0) dirs.add(path.slice(0, slash));
  }
  for (const d of dirs) {
    new Directory(base, ...d.split("/")).create({ intermediates: true, idempotent: true });
  }
  for (const [path, bytes] of Object.entries(files)) {
    new File(base, ...path.split("/")).writeSync(bytes);
  }

  marker.writeSync("1");
  return base;
}

/** 把 datafeed 浏览器 bundle 写进沙箱目录（每次挂载刷新，与版本锁定的 vendor 解压解耦）。 */
export async function writeDatafeedBundle(base: Directory): Promise<void> {
  const asset = Asset.fromModule(DATAFEED_MODULE);
  await asset.downloadAsync();
  const bytes = await new File(asset.localUri ?? asset.uri).bytes();
  // SDK 58 起 `write()` 改异步；用 `writeSync` 保持旧语义：返回即已落盘，且不把「另一个宿主正在加载
  // 同一份 datafeed.js」的覆盖窗口拉长成一次异步往返。
  new File(base, "datafeed.js").writeSync(bytes);
}
