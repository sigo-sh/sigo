/**
 * Spot Token Links —— HL spot 市场头部「More Info」项目方外链组（SIGLA-1268）。
 *
 * HL 官方前端对一批 spot token 在 Contract 旁给出 `More Info`：项目方 X / Telegram / 官网外链，
 * 数据源是前端硬编码映射表（官方 bundle `Md`，键 = base token **显示名**，如 `spotTokenDisplayName`
 * 产出的 `BTC`/`USDT`，非协议 L1 名），两网共用同一份表（不按 network 分支）。
 *
 * 表是官方 bundle `Md` 表的逐条手抄件：取证 2026-10-12，两网 `var Md={…}` 字面量逐字节相同
 * （testnet `assets/index-CS_rZqPS.js`，mainnet `assets/index-BQnwZrhY.js`），故本表不按 network 分支。
 * 会随官方发版漂移——刷新走 `pnpm hl:spot-token-links-drift`（只报告增删），按输出手改本表并更新上面的
 * chunk 名与日期。
 *
 * 官方渲染顺序固定 X → Telegram → Website（`jd` 函数），值全部经 {@link sanitizeExternalLink} 出口
 * 校验（与写死表同一出口，防表项抄错混进非法 scheme）。
 */
import { sanitizeExternalLink } from "./externalLinkGuard";

/** 项目方外链组：命中的键才存在，三者可能任意组合缺省（但不会全缺——全缺等价于没有这条记录）。 */
export interface SpotTokenLinks {
  readonly x?: string;
  readonly telegram?: string;
  readonly website?: string;
}

interface SpotTokenLinksEntry extends SpotTokenLinks {
  readonly displayName: string;
}

// ⚠️ drift 脚本按 `{ displayName: "…", x?: "…", telegram?: "…", website?: "…" }` 逐行解析本表——
// 改格式须同步改脚本 `scripts/hl-spot-token-links-drift.mjs`。
const SPOT_TOKEN_LINKS_ENTRIES: readonly SpotTokenLinksEntry[] = [
  { displayName: "PURR", x: "https://x.com/Hypurr" },
  {
    displayName: "HFUN",
    x: "https://x.com/hfunlabs",
    telegram: "https://t.me/+SJRiO42rufBmODBk",
    website: "https://hypurr.fun/",
  },
  {
    displayName: "CATBAL",
    x: "https://x.com/Catbal",
    telegram: "https://t.me/catbalhl",
    website: "https://www.catbal.io/",
  },
  {
    displayName: "SCHIZO",
    x: "https://x.com/schizo_on_hl",
    telegram: "https://t.me/+SJRiO42rufBmODBk",
  },
  {
    displayName: "JEFF",
    x: "https://x.com/JHyperliquid",
    telegram: "https://t.me/jeffhlportal",
    website: "https://jeff100x.com/",
  },
  {
    displayName: "POINTS",
    x: "https://x.com/points_hl",
    telegram: "https://t.me/+SJRiO42rufBmODBk",
  },
  { displayName: "RAGE", x: "https://x.com/rage_trade", website: "https://www.rage.trade/" },
  {
    displayName: "OMNIX",
    x: "https://x.com/OmniX_NFT",
    website: "https://omni-x.io/",
    telegram: "https://t.me/omni_x_nft",
  },
  {
    displayName: "BOZO",
    x: "https://x.com/Bozo_HL",
    telegram: "https://t.me/bozochathl",
    website: "https://linktr.ee/bozo_onhl",
  },
  { displayName: "RUG", x: "https://x.com/RUG_on_HL", telegram: "https://t.co/ZhwiUU0YND" },
  {
    displayName: "ATEHUN",
    x: "https://x.com/crypto_adair",
    website: "https://atehundred.com/",
    telegram: "https://t.me/atehundredollars",
  },
  { displayName: "RICH", x: "https://x.com/RICH_on_HL" },
  {
    displayName: "MONAD",
    x: "https://x.com/MonadOnHL",
    telegram: "https://t.me/+SJRiO42rufBmODBk",
  },
  { displayName: "DIME", x: "https://x.com/paradex", website: "https://www.paradex.trade/" },
  {
    displayName: "LMTS",
    x: "https://x.com/trylimitless",
    website: "https://limitless.exchange/markets",
  },
  {
    displayName: "CZ",
    x: "https://x.com/CZonHL",
    telegram: "https://t.me/CZonHL",
    website: "https://czre.lease/",
  },
  {
    displayName: "WAGMI",
    x: "https://x.com/wagmi_hl",
    telegram: "https://t.me/wagmi_hl",
    website: "https://wa.gmi.fun/",
  },
  {
    displayName: "LICK",
    x: "https://x.com/lick_fun",
    telegram: "https://t.me/lickfun",
    website: "https://www.lick.fun/",
  },
  { displayName: "CHINA", x: "https://x.com/CHINAonHL" },
  {
    displayName: "HOPE",
    x: "https://x.com/HopeOnHL",
    telegram: "https://t.me/hopeonhl",
    website: "https://hypercycle.xyz/",
  },
  { displayName: "PIGEON", x: "https://x.com/PigeonHL" },
  {
    displayName: "PILL",
    x: "https://x.com/PillCoinHL",
    telegram: "https://t.me/+5aoZxsJz-XA2ZWM5",
    website: "https://www.hyperpill.xyz/",
  },
  { displayName: "ILIENS", x: "https://x.com/XULIAN_on_hl" },
  { displayName: "XULIAN", x: "https://x.com/XULIAN_on_hl" },
  { displayName: "GUP", x: "https://x.com/gup_the_pug" },
  { displayName: "TJIF", x: "https://x.com/TJIF_HL" },
  { displayName: "PANDA", x: "https://x.com/panda_on_hl" },
  { displayName: "FRIED", x: "https://x.com/hypurrfried" },
  { displayName: "CATNIP", x: "https://x.com/CatnipHL", telegram: "https://t.me/CatnipHL" },
  { displayName: "BIGBEN", x: "https://x.com/XULIAN_on_hl" },
  { displayName: "FARMED", x: "https://x.com/FarmedToken" },
  {
    displayName: "KOBE",
    x: "https://x.com/KobeCoin24",
    telegram: "https://t.me/+SJRiO42rufBmODBk",
  },
  {
    displayName: "LORA",
    x: "https://x.com/LORA_on_hl",
    telegram: "https://t.me/+SJRiO42rufBmODBk",
  },
  { displayName: "GUESS", x: "https://x.com/GUESSxHL", website: "https://www.guess.gs/" },
  {
    displayName: "MBAPPE",
    x: "https://x.com/mbappe_HL",
    website: "http://mbenivini.com",
    telegram: "https://t.me/mbappe_HL",
  },
  { displayName: "JEET", x: "https://x.com/JEETonHL" },
  {
    displayName: "FUN",
    x: "https://x.com/HyperFunX",
    telegram: "https://t.me/hyperfun_hl",
    website: "https://hyp.fun/",
  },
  { displayName: "BID", x: "https://x.com/bidbidcoin" },
  { displayName: "PIP", x: "https://x.com/PipOnHL", telegram: "https://t.me/piponhl" },
  {
    displayName: "YEETI",
    x: "https://x.com/YeetiOnHL",
    telegram: "https://t.me/yeetionhl",
    website: "https://www.yeetionhl.xyz/",
  },
  {
    displayName: "UP",
    x: "https://x.com/uponhl",
    telegram: "https://t.me/uponhl",
    website: "https://www.uponhl.io/",
  },
  { displayName: "NIGGO", x: "https://x.com/niggoonhl", website: "https://www.findingniggo.art" },
  {
    displayName: "LUCKY",
    x: "https://x.com/LUCKY_Intern",
    website: "https://luckyonhl.xyz/",
    telegram: "https://t.me/lucky_hyperliquid",
  },
  {
    displayName: "MAGA",
    x: "https://x.com/Maga_HL",
    telegram: "https://t.me/maga_hl",
    website: "https://maga.club/",
  },
  {
    displayName: "STRICT",
    x: "https://x.com/STRICTLIST",
    telegram: "https://t.me/+SJRiO42rufBmODBk",
  },
  {
    displayName: "LQNA",
    x: "https://x.com/LiquinaHL",
    telegram: "https://t.me/LQnians",
    website: "https://liquina.ai/",
  },
  { displayName: "FRUDO", x: "https://x.com/FrudoHL", website: "https://linktr.ee/frudo" },
  {
    displayName: "SPH",
    x: "https://x.com/sph800cto",
    website: "https://sph800.com",
    telegram: "https://t.me/sph800",
  },
  {
    displayName: "LAUNCH",
    x: "https://x.com/hyperlauncherai",
    website: "https://hyperlauncher.ai/",
    telegram: "https://t.me/hyperlauncher",
  },
  {
    displayName: "HPYH",
    x: "https://x.com/hyphe_on_hl",
    website: "https://www.hyphe.fun/",
    telegram: "https://t.me/hyphebonanza",
  },
  {
    displayName: "FARM",
    x: "https://x.com/thefarmdotfun",
    website: "https://thefarm.fun",
    telegram: "https://t.me/thefarmdotfun",
  },
  { displayName: "AUTIST", x: "https://x.com/autisthyper", telegram: "https://t.me/autisthl" },
  { displayName: "LADY", x: "https://x.com/lady_on_hl", website: "https://hyperlady.xyz" },
  { displayName: "PICKL", x: "https://x.com/HYPICKL", telegram: "https://t.me/hypickl" },
  {
    displayName: "CHEF",
    x: "https://x.com/chefonHL",
    website: "https://linktr.ee/chefhl",
    telegram: "https://t.me/chefhl",
  },
  {
    displayName: "ADHD",
    website: "https://adhdhl.com",
    x: "https://x.com/ADHD_HL",
    telegram: "https://t.me/+Cp44wrzmct8yNDM1",
  },
  { displayName: "HOLD", x: "https://x.com/HyperliquidGold" },
  { displayName: "VAPOR", x: "https://x.com/vaporwarefun", website: "https://www.vaporware.fun/" },
  { displayName: "MONPRO", x: "https://x.com/monprotocol", website: "https://monprotocol.ai/" },
  {
    displayName: "GENESY",
    x: "https://x.com/GenesyHL",
    website: "https://genesy.fun/",
    telegram: "https://t.me/genesyhl",
  },
  {
    displayName: "SOLV",
    x: "https://x.com/SolvProtocol",
    website: "https://solv.finance/",
    telegram: "https://t.me/Solv_Protocol",
  },
  {
    displayName: "TIME",
    x: "https://x.com/timeswaplabs",
    website: "https://t.me/timeswap",
    telegram: "https://timeswap.io/",
  },
  {
    displayName: "SOVRN",
    x: "https://x.com/sovrunofficial",
    website: "https://www.sovrun.org/",
    telegram: "https://t.me/SovrunAnn",
  },
  { displayName: "STAR", x: "https://x.com/GetStarMeme", website: "https://www.star.meme/" },
  {
    displayName: "ORA",
    x: "https://x.com/OraProtocol",
    website: "https://ora.io",
    telegram: "https://t.me/real_ora_io",
  },
  {
    displayName: "CAT",
    x: "https://x.com/liquidcatHL",
    website: "https://liquidcat.io/",
    telegram: "https://t.me/+6RtWOjej4pg4ZGRh",
  },
  {
    displayName: "GOD",
    x: "https://x.com/ValhallaFdn",
    website: "https://www.valhallafoundation.xyz/",
  },
  { displayName: "WOW", x: "https://x.com/wow_hype", website: "https://wowhl.xyz/" },
  {
    displayName: "LIQD",
    x: "https://x.com/liquidlaunchhl",
    website: "https://liquidlaunch.app/",
    telegram: "https://t.me/LL_portal",
  },
  { displayName: "HWTR", x: "https://x.com/HedgewaterDAO", website: "https://www.hedgewater.xyz/" },
  {
    displayName: "FLY",
    x: "https://x.com/hyperflyai",
    website: "http://hyperfly.sh/",
    telegram: "https://t.me/hyperfly_portal",
  },
  { displayName: "BTC", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "ETH", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "VORTX", x: "https://x.com/vortx_hl", website: "https://vortx.gg/" },
  {
    displayName: "BEATS",
    x: "https://x.com/0xbeatsai",
    website: "https://www.beatsfoundation.com/",
  },
  { displayName: "H", x: "https://x.com/Shoebill_H", telegram: "https://t.me/HCRCTO" },
  { displayName: "FEUSD", x: "https://x.com/felixprotocol", website: "https://usefelix.xyz/" },
  {
    displayName: "VEGAS",
    x: "https://x.com/vegas_hl",
    telegram: "https://t.me/vegas_hl",
    website: "https://vegas.fun/",
  },
  {
    displayName: "QUANT",
    x: "https://x.com/hypurrquant",
    telegram: "https://t.me/hypurrquantannouncement",
    website: "https://hypurrquant.com/",
  },
  {
    displayName: "BUDDY",
    x: "https://x.com/alrightbuddyHL",
    telegram: "https://t.me//alrightbuddyHL",
    website: "https://alrightbuddy.meme/",
  },
  { displayName: "USDE", x: "https://x.com/ethena_labs", website: "https://ethena.fi/" },
  { displayName: "USDT", x: "https://x.com/USDT0_to", website: "https://usdt0.to/" },
  { displayName: "FARTCOIN", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "SOL", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "FUND", x: "https://x.com/hl_fund", website: "https://hl.fund/" },
  { displayName: "HEAD", website: "https://headtohead.app/" },
  { displayName: "PEG", x: "https://x.com/HyperstableX", website: "https://hyperstable.xyz/" },
  { displayName: "USDHL", x: "https://x.com/usd_hl", website: "https://usdhl.xyz/" },
  { displayName: "RAT", x: "https://x.com/ratracecombat", website: "https://ratracecombat.com" },
  {
    displayName: "FRCT",
    x: "https://x.com/fractality_fi",
    website: "https://beta.fractality.xyz/",
  },
  { displayName: "USR", x: "https://x.com/ResolvLabs", website: "https://resolv.xyz/" },
  {
    displayName: "PURRO",
    x: "https://x.com/purro_xyz",
    website: "https://purro.xyz/",
    telegram: "https://t.me/purro_xyz",
  },
  { displayName: "XAUT", x: "https://x.com/usdt0_to", website: "https://gold.usdt0.to/" },
  {
    displayName: "PENGU",
    x: "https://x.com/pudgypenguins",
    website: "https://www.pudgypenguins.com/",
  },
  { displayName: "USH", x: "https://x.com/HyperstableX", website: "https://hyperstable.xyz/" },
  { displayName: "PUMP", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "HORSY", x: "https://x.com/horsyonhl", website: "https://horsy.games" },
  { displayName: "SPX", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "SPCXD", x: "https://x.com/DinariGlobal", website: "https://dinari.com/" },
  { displayName: "QQQM", x: "https://x.com/meltfinance", website: "https://melt.finance/" },
  { displayName: "BONK", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "ANSEM", x: "https://x.com/blknoiz06", website: "https://www.blackbullsol.com/" },
  {
    displayName: "APU",
    x: "https://x.com/ApusCoin",
    website: "https://apu.io/",
    telegram: "https://t.me/apuclub",
  },
  { displayName: "EX", x: "https://x.com/Yolodotex", website: "https://www.yoloex.io" },
  { displayName: "HREKT", x: "https://x.com/rektdrinks", website: "https://rekt.com" },
  { displayName: "RUB", x: "https://x.com/RubiFi_HL", website: "https://www.rub.finance/" },
  { displayName: "USDXL", x: "https://x.com/hypurrfi", website: "https://www.hypurr.fi/" },
  { displayName: "LTHREE", x: "https://x.com/layer3xyz", website: "https://layer3.xyz/" },
  {
    displayName: "MNT",
    x: "https://x.com/Mantle_Official",
    telegram: "https://t.me/mantlenetwork",
  },
  {
    displayName: "LINK0",
    x: "https://x.com/HyBridgeHL",
    website: "https://hl0.to/",
    telegram: "https://t.me/HyBridgeHL",
  },
  { displayName: "SLAY", x: "https://x.com/satlayer", website: "https://www.satlayer.xyz" },
  { displayName: "REI", x: "https://x.com/reinetwork0x", website: "https://reisearch.box" },
  {
    displayName: "REX",
    x: "https://x.com/revoxdotai",
    website: "https://www.revox.ai",
    telegram: "https://t.me/ReadONCommunity",
  },
  {
    displayName: "PUP",
    x: "https://x.com/Upheavalfi",
    website: "https://upheaval.fi/",
    telegram: "https://t.me/upheavalgrp",
  },
  {
    displayName: "USDH",
    x: "https://x.com/nativemarkets",
    website: "https://www.nativemarkets.com ",
    telegram: "https://t.me/nativemarkets",
  },
  { displayName: "XPL", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "2Z", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  {
    displayName: "AAVE0",
    x: "https://x.com/HyBridgeHL",
    website: "https://hl0.to/",
    telegram: "https://t.me/HyBridgeHL",
  },
  {
    displayName: "AVAX0",
    x: "https://x.com/HyBridgeHL",
    website: "https://hl0.to/",
    telegram: "https://t.me/HyBridgeHL",
  },
  { displayName: "AVAX", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "SEDA", x: "https://x.com/sedaprotocol", website: "https://seda.xyz" },
  { displayName: "ENA", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "KNTQ", x: "https://x.com/kinetiq_xyz", website: "https://kinetiq.xyz/" },
  { displayName: "KHYPE", x: "https://x.com/kinetiq_xyz", website: "https://kinetiq.xyz/" },
  {
    displayName: "BZEC",
    x: "https://x.com/_Bitfrost_",
    website: "https://bitfrost.xyz/",
    telegram: "https://t.me/bitfrost_hl",
  },
  { displayName: "MON", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "VIRTUAL", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "AXL", x: "https://x.com/axelar", website: "https://www.axelar.network/" },
  {
    displayName: "MOVE",
    x: "https://x.com/moveindustries",
    website: "https://movementnetwork.xyz",
  },
  {
    displayName: "CREAM",
    x: "https://x.com/CreamdotFinance",
    website: "https://app.cream.finance/",
  },
  { displayName: "STABLE", x: "https://x.com/stable", website: "https://www.stable.xyz/" },
  { displayName: "HAR", x: "https://x.com/harmonixfi", website: "https://harmonix.fi/" },
  { displayName: "SOON", x: "https://x.com/soon_svm", website: "https://soo.network/" },
  {
    displayName: "BNB0",
    x: "https://x.com/HyBridgeHL",
    website: "https://hl0.to/",
    telegram: "https://t.me/HyBridgeHL",
  },
  { displayName: "AZTEC", x: "https://x.com/aztecnetwork", website: "https://aztec.network/" },
  { displayName: "QONE", x: "https://x.com/qlabsofficial", website: "https://www.qonetoken.io" },
  { displayName: "SWAP", x: "https://x.com/HyperSwap", website: "https://hyperswap.exchange/" },
  { displayName: "HPL", x: "https://x.com/hyperlendx", website: "https://hyperlend.finance/" },
  { displayName: "ZAMA", x: "https://x.com/zama", website: "https://www.zama.org/" },
  { displayName: "ZEC", x: "https://x.com/unitxyz", website: "https://hyperunit.xyz/" },
  { displayName: "SEI", x: "https://x.com/SeiNetwork", website: "https://www.sei.io/" },
  { displayName: "BASED", x: "https://x.com/BasedOneX", website: "https://based.one/" },
  { displayName: "NAV", x: "https://x.com/navio_official", website: "https://nav.io" },
  { displayName: "SYN", x: "https://x.com/synapseprotocol", website: "https://hypercall.xyz" },
  { displayName: "HMT", x: "https://x.com/human_protocol", website: "https://humanprotocol.org/" },
  { displayName: "DRV", x: "https://x.com/DeriveXYZ", website: "https://www.derive.xyz/" },
  { displayName: "NIL", x: "https://x.com/nillion", website: "https://nillion.com/" },
  { displayName: "NEAR", x: "https://x.com/NEARProtocol", website: "https://www.near.org/" },
  {
    displayName: "HTAO",
    x: "https://x.com/hypertaoHL",
    website: "https://bridge.mentatminds.com/",
  },
  { displayName: "MUX", x: "https://x.com/xstocksfi", website: "https://xstocks.fi" },
  { displayName: "NVDAX", x: "https://x.com/xstocksfi", website: "https://xstocks.fi" },
  { displayName: "SKHYX", x: "https://x.com/xstocksfi", website: "https://xstocks.fi" },
  { displayName: "QQQX", x: "https://x.com/xstocksfi", website: "https://xstocks.fi" },
  { displayName: "SPYX", x: "https://x.com/xstocksfi", website: "https://xstocks.fi" },
  { displayName: "FLOCK", x: "https://x.com/flock_io", website: "https://www.flock.io/" },
  {
    displayName: "TREAD",
    x: "https://x.com/treadfoundation",
    website: "http://treadfoundation.com/",
  },
];

const SPOT_TOKEN_LINKS_BY_DISPLAY_NAME: ReadonlyMap<string, SpotTokenLinks> = new Map(
  SPOT_TOKEN_LINKS_ENTRIES.map(({ displayName, ...links }) => [displayName, links]),
);

/**
 * base token 显示名命中官方外链表 → 外链组；未命中 → `undefined`（渲染侧据此决定是否出 `tokenAnnotation`
 * 兜底、以及是否渲染 `More Info` 格）。表值已经过 {@link sanitizeExternalLink} 校验，调用侧可直接渲染。
 */
export function spotTokenLinks(baseDisplayName: string): SpotTokenLinks | undefined {
  const entry = SPOT_TOKEN_LINKS_BY_DISPLAY_NAME.get(baseDisplayName);
  if (entry === undefined) return undefined;
  const x = sanitizeExternalLink(entry.x);
  const telegram = sanitizeExternalLink(entry.telegram);
  const website = sanitizeExternalLink(entry.website);
  return {
    ...(x !== undefined ? { x } : {}),
    ...(telegram !== undefined ? { telegram } : {}),
    ...(website !== undefined ? { website } : {}),
  };
}
