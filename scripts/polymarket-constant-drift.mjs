#!/usr/bin/env node
// polymarket-constant-drift.mjs
// Polymarket 钱包推导常量的漂移探针。
//
// ── 为什么会有这个探针（别当过度设计删掉它）─────────────────────────────────────────
// ADR-0066 决策 2 定了**不引官方 SDK**（充值全部所需 = 纯推导 + 链上只读 + 一个 POST + 轮询 +
// 一次 balanceOf；而 `@polymarket/client` 的公开路径 `createSecureClient` 会**强制签名 + 自动部署
// 钱包**，与本期零签名目标正面冲突）。代价是：
//
//   `contexts/prediction/src/domain/calculators/account/polymarketWallets.ts` 里那组推导常量
//   （factory / beacon / implementation / proxy / safe / initCodeHash）是从 SDK 的 **sourcemap**
//   里挖出来的 —— 这些函数全被标 `@internal`（**无 API 稳定性承诺**），官方改动**不会通知我们**。
//
// 失败模式：**我们算出错误的地址 → 用户把钱打过去 → 静默丢钱。** 这与本 effort 的头号 anti-goal
// 是同一个。且**文档已被实测证明系统性落后于实现**（链清单 / 最小额 / 字段名 / SDK 函数名全错，
// findings §7）⇒ **不能靠读文档发现漂移**，只能盯 npm 上的发布产物与链上真值。
//
// 照仓库既有判据：**可 lint 化的约定免费搭车、不可 lint 的才上 bespoke 探针**。这条 lint 不了 ⇒ 上探针。
//
// ── 它跑在哪，为什么（票 08 要求实现者裁决并写明理由）───────────────────────────────
// **进 CI，但走 schedule（每日）+ 手动 dispatch，不进 PR 闸**。理由：
//   1. **必须自动**：失败模式是**资金损失**而非代码质量 ⇒ 不能只当 agent 护栏（`react-doctor` 那样
//      靠人记得跑）。每日跑 = 漂移 24h 内必被发现，远快于「等用户报障」。
//   2. **不该拦 PR**：漂移**不是任何一个 PR 引入的**——它是 Polymarket 那边改了东西。拿它红掉一个
//      改 CSS 的 PR 是在惩罚错误的人，且会训练大家忽略红灯。
//   3. **需要联网**（npm + 公共 RPC + bridge API），而网络抖动 ≠ 漂移 ⇒ **脱网优雅退出 0**（见下）。
// 本地随时可跑：`node scripts/polymarket-constant-drift.mjs`
//
// 退出码：0 = 无漂移（或网络不可达，已跳过）；1 = **确认漂移**（附旧值 → 新值）。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const WALLETS_SRC = join(
  repoRoot,
  "contexts/prediction/src/domain/calculators/account/polymarketWallets.ts",
);
const CHAIN_READER_SRC = join(
  repoRoot,
  "contexts/prediction/src/infrastructure/chain/PolygonChainReader.ts",
);

const NPM_PACKAGE = "@polymarket/client";
/** 官方推荐的发布线是 beta（`latest` 反而更旧：实测 latest=0.1.0-beta.14 而 beta=0.1.0-beta.17）。 */
const NPM_DIST_TAG = "beta";
const POLYGON_RPC = "https://polygon-bor-rpc.publicnode.com";
const BRIDGE_URL = "https://bridge.polymarket.com";
/** `factory.BEACON()` —— 它决定推导走 BEACON 还是 UUPS 分支。 */
const BEACON_SELECTOR = "0x49493a4d";
/** 已知的四个 bridge 地址族；多出来的 key = 出现了新的非-EVM 链（见下 checkAddressFamilies）。 */
const KNOWN_FAMILIES = ["evm", "svm", "tron", "btc"];

const NETWORK_TIMEOUT_MS = 20_000;

const drift = [];
const skipped = [];

const report = (what, expected, actual) => drift.push({ what, expected, actual });

/** 网络不可达 ≠ 漂移：任何取数失败都记为 skip（并最终退出 0），绝不误报。 */
async function tryFetch(url, options = {}) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
      ...options,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response;
  } catch (error) {
    skipped.push(`${url} — ${error.message}`);
    return null;
  }
}

/** 从我们的源码里读出常量（**不 import**：这是 .ts，且探针要能脱离构建跑）。 */
function readOurConstants() {
  const src = readFileSync(WALLETS_SRC, "utf8");
  const block = /POLYMARKET_WALLET_CONFIG = \{([\s\S]*?)\n\}/.exec(src);
  if (!block) throw new Error(`没能在 ${WALLETS_SRC} 里找到 POLYMARKET_WALLET_CONFIG`);
  const ours = {};
  for (const m of block[1].matchAll(/(\w+):\s*"(0x[0-9a-fA-F]+)"/g)) ours[m[1]] = m[2];
  return ours;
}

/** 我们的 pUSD 合约常量。 */
function readOurPusd() {
  const src = readFileSync(CHAIN_READER_SRC, "utf8");
  const m = /PUSD_ADDRESS: Address = "(0x[0-9a-fA-F]+)"/.exec(src);
  if (!m) throw new Error(`没能在 ${CHAIN_READER_SRC} 里找到 PUSD_ADDRESS`);
  return m[1];
}

const sameAddress = (a, b) => a?.toLowerCase() === b?.toLowerCase();

/**
 * 从 npm 上**当前发布的**包里抽出 production 环境的常量。
 *
 * 解析 **minified `dist/index.js`** 而非 sourcemap：sourcemap 是可选产物（哪天不发了探针就瞎了），
 * 而 `name:"production",chainId:137` 这个锚点在压缩产物里稳定存在。
 * ⚠️ 必须锚定 production —— 包里还有 `preproduction`（**chainId 同为 137**，认错了会拿到另一套地址）。
 */
async function fetchSdkConstants() {
  const meta = await tryFetch(`https://registry.npmjs.org/${NPM_PACKAGE}`);
  if (!meta) return null;
  const json = await meta.json();
  const version = json["dist-tags"]?.[NPM_DIST_TAG];
  if (!version) {
    skipped.push(`npm dist-tag ${NPM_DIST_TAG} 不存在`);
    return null;
  }

  const tarballUrl = json.versions?.[version]?.dist?.tarball;
  const tarball = tarballUrl ? await tryFetch(tarballUrl) : null;
  if (!tarball) return null;

  // 不引 tar 依赖：gzip 由 DecompressionStream 解，tar 头自己走一遍（只为取一个文件）。
  const bytes = new Uint8Array(await tarball.arrayBuffer());
  const index = await extractTarGzEntry(bytes, "package/dist/index.js");
  if (!index) {
    skipped.push(`${NPM_PACKAGE}@${version} 里没有 dist/index.js（包结构变了？）`);
    return null;
  }

  const anchor = /name:"production",chainId:137/.exec(index);
  if (!anchor) {
    // 锚点没了本身就值得报——但它是**结构**变化不是**值**漂移，且可能只是压缩风格变了 ⇒ 记 skip
    // 让人去看，不红。
    skipped.push(`${NPM_PACKAGE}@${version}：找不到 production 锚点（压缩结构变了，探针需更新）`);
    return null;
  }

  // 锚点之后的窗口足够覆盖 walletDerivation + contracts.collateralToken。
  const window = index.slice(anchor.index, anchor.index + 2000);
  const pick = (key) =>
    new RegExp(`${key}:(?:expectEvmAddress\\()?"(0x[0-9a-fA-F]+)"`).exec(window)?.[1] ?? null;

  return {
    version,
    walletDerivation: {
      depositWalletFactory: pick("depositWalletFactory"),
      depositWalletBeacon: pick("depositWalletBeacon"),
      depositWalletImplementation: pick("depositWalletImplementation"),
      proxyFactory: pick("proxyFactory"),
      proxyImplementation: pick("proxyImplementation"),
      safeFactory: pick("safeFactory"),
      safeInitCodeHash: pick("safeInitCodeHash"),
    },
    collateralToken: pick("collateralToken"),
  };
}

/** 极简 tar.gz 单文件抽取（512B 头 + 512B 对齐；只认我们要的那个 name）。 */
async function extractTarGzEntry(gzBytes, wantedName) {
  const stream = new Blob([gzBytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const tar = new Uint8Array(await new Response(stream).arrayBuffer());
  const decoder = new TextDecoder();

  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    const name = decoder.decode(header.subarray(0, 100)).replace(/\0.*$/, "");
    if (name === "") break; // 结束块
    const size =
      parseInt(decoder.decode(header.subarray(124, 136)).replace(/\0.*$/, "").trim(), 8) || 0;
    const body = offset + 512;
    if (name === wantedName) return decoder.decode(tar.subarray(body, body + size));
    offset = body + Math.ceil(size / 512) * 512;
  }
  return null;
}

/** 链上 `factory.BEACON()` —— 决定推导走哪条分支。 */
async function fetchOnChainBeacon(factory) {
  const response = await tryFetch(POLYGON_RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to: factory, data: BEACON_SELECTOR }, "latest"],
    }),
  });
  if (!response) return null;
  const json = await response.json();
  const result = json?.result;
  if (typeof result !== "string" || result.length < 66) {
    skipped.push(`eth_call BEACON() 返回异常：${JSON.stringify(json)?.slice(0, 120)}`);
    return null;
  }
  return `0x${result.slice(-40)}`;
}

/**
 * bridge 的地址族**金丝雀**（票 05 的配套闸）。
 *
 * `contexts/prediction/src/domain/entities/SupportedAsset.ts` 的链→地址族映射对**未知链默认落
 * `evm`**，其成立前提是：**一条新的非-EVM 链必然需要一个新的地址族**（Sui 的钱不可能打进 EVM 地址）
 * ⇒ 新地址族会在 `POST /deposit` 的响应里冒出我们不认识的 key。**那个 key 就是信号。**
 * 没有这一条，新增一条非-EVM 链会**静默**地把用户的钱指向 EVM 地址。
 */
async function checkAddressFamilies() {
  // 用一个确定性的、无关紧要的地址探形状即可（该 API 对任何地址都返 201，findings §4.2）。
  const probeAddress = "0x000000000000000000000000000000000000dEaD";
  const response = await tryFetch(`${BRIDGE_URL}/deposit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ address: probeAddress }),
  });
  if (!response) return;

  const json = await response.json();
  const families = Object.keys(json?.address ?? {});
  if (families.length === 0) {
    skipped.push("POST /deposit 未返回 address 对象");
    return;
  }

  const unknown = families.filter((f) => !KNOWN_FAMILIES.includes(f));
  if (unknown.length > 0) {
    report(
      "bridge 地址族（出现新族 ⇒ 可能新增了非-EVM 链，链→族映射会把它静默当成 EVM）",
      KNOWN_FAMILIES.join(", "),
      families.join(", "),
    );
  }
  for (const family of KNOWN_FAMILIES) {
    if (!families.includes(family)) {
      report(
        `bridge 地址族 \`${family}\` 消失（mapDepositAddresses 会开始整面报错）`,
        family,
        "缺失",
      );
    }
  }
}

async function main() {
  const ours = readOurConstants();
  const ourPusd = readOurPusd();

  const sdk = await fetchSdkConstants();
  if (sdk) {
    console.log(`比对 ${NPM_PACKAGE}@${sdk.version}（dist-tag: ${NPM_DIST_TAG}）`);
    for (const [key, expected] of Object.entries(ours)) {
      const actual = sdk.walletDerivation[key];
      if (actual === null || actual === undefined) {
        skipped.push(`SDK 里没抽到 ${key}（压缩结构变了？）`);
        continue;
      }
      if (!sameAddress(expected, actual)) report(`推导常量 \`${key}\``, expected, actual);
    }
    if (sdk.collateralToken && !sameAddress(ourPusd, sdk.collateralToken)) {
      report(
        "pUSD 合约 `PUSD_ADDRESS`（抵押品换了 = 余额/到账判据全错）",
        ourPusd,
        sdk.collateralToken,
      );
    }
  }

  const beacon = await fetchOnChainBeacon(ours.depositWalletFactory);
  if (beacon !== null) {
    if (!sameAddress(beacon, ours.depositWalletBeacon)) {
      report(
        "链上 `factory.BEACON()`（它决定新钱包走 BEACON 还是 UUPS 分支）",
        ours.depositWalletBeacon,
        beacon,
      );
    }
  }

  await checkAddressFamilies();

  for (const note of skipped) console.log(`  ⚠️  跳过：${note}`);

  if (drift.length === 0) {
    console.log(
      skipped.length > 0
        ? "✓ [polymarket-constant-drift] 未发现漂移（部分检查因网络/结构原因跳过，见上）。"
        : "✓ [polymarket-constant-drift] 未发现漂移：推导常量、pUSD 合约、链上 BEACON()、bridge 地址族全部与我们的代码一致。",
    );
    return;
  }

  console.error(`\n✗ [polymarket-constant-drift] 发现 ${drift.length} 处漂移：\n`);
  for (const { what, expected, actual } of drift) {
    console.error(`  ${what}`);
    console.error(`    我们的值: ${expected}`);
    console.error(`    现在的值: ${actual}\n`);
  }
  console.error(
    "🔴 这不是「测试挂了」——它意味着我们算出的钱包地址可能已经**不是用户的钱真正会到的地方**。\n" +
      "   在改任何常量之前先读 ADR-0066 决策 2 与 `.scratch/prediction-deposit/issues/08-*.md`，\n" +
      "   并用 findings §3.1/§3.2 的黄金向量重新对链上实测。**别只为了把 CI 弄绿而改常量。**",
  );
  process.exitCode = 1;
}

await main();
