/**
 * Spot Token Display Name —— HL spot token 的「L1 名 → 显示名」读能力（SIGLA-1019，ADR-0167）。
 *
 * HL 官方前端对一批 spot token 不展示 `spotMeta.tokens[].name`（L1 名，协议身份），而展示一份
 * 前端硬编码映射表里的显示名（如 testnet `1204 TZERO → USDT`、mainnet `268 USDT0 → USDT`）。
 * 显示名只进渲染与 URL；下单 / 签名 / spotSend token 字符串 / WS 订阅 / 持久化 key 一律仍用 L1 名或 index。
 *
 * 表是官方 bundle `Fh` 表（`Ph(index, l1Name, displayName)`，按 `Testnet` / `Mainnet` 分）的逐条手抄件：
 * 取证 2026-10-06，mainnet 站 `config-DWzED1yW.js` / testnet 站 `config-CzV_vuCS.js`（两份 bundle 的 `Fh` 逐字相同）。
 * 会随官方发版漂移——刷新走 `pnpm hl:spot-display-name-drift`（只报告增删），按输出手改本表并更新上面的 bundle 名与日期。
 *
 * 与官方的一处有意偏离：官方只按 index 查表；这里还要求 L1 名属于该显示名的**来源组**
 * （表里映射到同一显示名的全部 l1Name）才改名，防 token index 漂移（或表抄错）把别的 token
 * 误显示成 USDT / BTC 这类高信任名。按组而非逐条校验，是因为官方表自己会在组内抄错：
 * testnet `1474 UENA` / `1397 UUENA` 与链上（2026-10-08 spotMeta：1474 = UUENA、1397 = UENA）恰好互换，
 * 官方只认 index 不受影响；本表须与官方逐字一致（drift 脚本按条比对），故在校验侧容忍。
 */
import type { Network } from "./NetworkConfig";

/** 官方映射表的一条：token index + L1 名（校验用）+ 显示名。 */
export interface SpotTokenDisplayNameEntry {
  readonly index: number;
  readonly l1Name: string;
  readonly displayName: string;
}

// ⚠️ drift 脚本按 `{ index: N, l1Name: "…", displayName: "…" }` 逐行解析本表——改格式须同步改脚本。
const TESTNET_SPOT_TOKEN_DISPLAY_NAMES: readonly SpotTokenDisplayNameEntry[] = [
  { index: 1129, l1Name: "UNIT", displayName: "BTC" },
  { index: 1242, l1Name: "UETH", displayName: "ETH" },
  { index: 1279, l1Name: "USOL", displayName: "SOL" },
  { index: 1301, l1Name: "UFART", displayName: "FARTCOIN" },
  { index: 1204, l1Name: "TZERO", displayName: "USDT" },
  { index: 1344, l1Name: "UPUMP", displayName: "PUMP" },
  { index: 100, l1Name: "PUMP", displayName: "PUMP-26" },
  { index: 1370, l1Name: "USPXS", displayName: "SPX" },
  { index: 1398, l1Name: "UXPL", displayName: "XPL" },
  { index: 1427, l1Name: "UDZ", displayName: "2Z" },
  { index: 1426, l1Name: "UMON", displayName: "MON" },
  { index: 1474, l1Name: "UENA", displayName: "ENA" },
  { index: 1397, l1Name: "UUENA", displayName: "ENA" },
  { index: 1526, l1Name: "XZEC", displayName: "ZEC" },
  { index: 1834, l1Name: "UAVAX", displayName: "AVAX" },
  { index: 1588, l1Name: "UUVIRT", displayName: "VIRTUAL" },
];

const MAINNET_SPOT_TOKEN_DISPLAY_NAMES: readonly SpotTokenDisplayNameEntry[] = [
  { index: 197, l1Name: "UBTC", displayName: "BTC" },
  { index: 221, l1Name: "UETH", displayName: "ETH" },
  { index: 254, l1Name: "USOL", displayName: "SOL" },
  { index: 269, l1Name: "UFART", displayName: "FARTCOIN" },
  { index: 268, l1Name: "USDT0", displayName: "USDT" },
  { index: 292, l1Name: "HPENGU", displayName: "PENGU" },
  { index: 297, l1Name: "XAUT0", displayName: "XAUT" },
  { index: 299, l1Name: "UPUMP", displayName: "PUMP" },
  { index: 26, l1Name: "PUMP", displayName: "PUMP-26" },
  { index: 19, l1Name: "ANSEM", displayName: "ANSEM-19" },
  { index: 844, l1Name: "UANSEM", displayName: "ANSEM" },
  { index: 319, l1Name: "UUUSPX", displayName: "SPX" },
  { index: 320, l1Name: "UBONK", displayName: "BONK" },
  { index: 246, l1Name: "WMNT", displayName: "MNT" },
  { index: 343, l1Name: "UXPL", displayName: "XPL" },
  { index: 361, l1Name: "UDZ", displayName: "2Z" },
  { index: 338, l1Name: "UENA", displayName: "ENA" },
  { index: 164, l1Name: "MON", displayName: "MONPRO" },
  { index: 383, l1Name: "UMON", displayName: "MON" },
  { index: 395, l1Name: "MMOVE", displayName: "MOVE" },
  { index: 419, l1Name: "UZEC", displayName: "ZEC" },
  { index: 437, l1Name: "HSEI", displayName: "SEI" },
  { index: 443, l1Name: "UVIRT", displayName: "VIRTUAL" },
  { index: 451, l1Name: "UAVAX", displayName: "AVAX" },
  { index: 513, l1Name: "ONEAR", displayName: "NEAR" },
  { index: 842, l1Name: "HNIL", displayName: "NIL" },
];

interface SpotTokenDisplayNameTable {
  readonly byIndex: ReadonlyMap<number, SpotTokenDisplayNameEntry>;
  /** 显示名 → 映射到它的全部 L1 名（来源组）。 */
  readonly sourceNames: ReadonlyMap<string, ReadonlySet<string>>;
}

function indexTable(entries: readonly SpotTokenDisplayNameEntry[]): SpotTokenDisplayNameTable {
  const sourceNames = new Map<string, Set<string>>();
  for (const entry of entries) {
    const group = sourceNames.get(entry.displayName) ?? new Set<string>();
    group.add(entry.l1Name);
    sourceNames.set(entry.displayName, group);
  }
  return { byIndex: new Map(entries.map((entry) => [entry.index, entry])), sourceNames };
}

const TABLES: Readonly<Record<Network, SpotTokenDisplayNameTable>> = {
  mainnet: indexTable(MAINNET_SPOT_TOKEN_DISPLAY_NAMES),
  testnet: indexTable(TESTNET_SPOT_TOKEN_DISPLAY_NAMES),
};

/**
 * spot token 的展示名：`(network, tokenIndex)` 命中官方映射表且 L1 名属于该显示名的来源组 → 显示名；
 * 否则原样返回 L1 名。只用于渲染与 URL，**不得**当 key / 协议参数。
 */
export function spotTokenDisplayName(network: Network, tokenIndex: number, l1Name: string): string {
  const table = TABLES[network];
  const entry = table.byIndex.get(tokenIndex);
  if (entry === undefined) return l1Name;
  return table.sourceNames.get(entry.displayName)?.has(l1Name) === true
    ? entry.displayName
    : l1Name;
}
