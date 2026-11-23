/**
 * Crypto 子类名单：全仓唯一一份手抄名单（ADR-0142 §3）。
 *
 * HL 没有给 validator 主 dex 的币写 annotation（实测 `perpAnnotation` 对 BTC / HYPE 返回 `null`），
 * 官方前端的 Crypto 子类也是硬编码名单，所以这里照抄官方 CoinSelector bundle 的 `ut` 表。
 *
 * **抄取日期 2026-09-24**（`app.hyperliquid.xyz` 的 `assets/series-*.js`；hash 会漂，以日期为准）。
 * 相对上一次抄取（2026-08-29）新增 `defi: PONS`、`meme: USELESS`，其余逐字不变。
 * 证据：`docs/spikes/hl-asset-categories/FINDINGS.md`（分支 `research/hl-asset-categories`）。
 *
 * 迁移期：web / mobile 壳的 `marketCategories.ts` 仍各留一份旧抄本，随 SIGLA-851 / 852 整文件删除。
 *
 * 只收主 dex 的裸 coin；一个币可以同属多个子类（如 INJ 同在 layer1 / defi），照抄不去重。
 * 键的顺序即子类展示顺序，与官方一致。
 */
export const CRYPTO_SUB_CLASSES = ["ai", "layer1", "layer2", "defi", "gaming", "meme"] as const;

export type CryptoSubClass = (typeof CRYPTO_SUB_CLASSES)[number];

export const CRYPTO_SUBCLASS_ROSTER: Readonly<Record<CryptoSubClass, ReadonlyArray<string>>> = {
  ai: "CHIP FET RNDR TAO NEAR WLD IO RENDER GRASS VIRTUAL AIXBT ZEREBRO GRIFFAIN VVV KAITO PROMPT 0G".split(
    " ",
  ),
  layer1:
    "ADA APT ATOM AVAX BCH BNB BSV BTC CFX DOT ETH FTM INJ KAS LTC MINA NEAR NEO POLYX RUNE SEI SOL SUI TIA TON TRX XRP ZEN kLUNC NTRN ETC ZETA DYM SAGA XLM ALGO HYPE S BERA IP OM INIT XPL 0G MON CC ICP STABLE XMR FOGO".split(
      " ",
    ),
  layer2:
    "MNT ZK BLAST ARB OP STARK MATIC POL IMX CELO SCR STRK MOVE LAYER LINEA HEMI MEGA LIT AZTEC".split(
      " ",
    ),
  defi: "AAVE BNT COMP CRV DYDX FRAX GMX INJ LDO LINK PENDLE PYTH RLB RUNE SNX SUSHI TRB UNI RSR JTO MAV CAKE UMA ALT JUP ETHFI REZ BANANA ENA EIGEN MORPHO WCT RESOLV SYRUP PUMP SKY STBL MET AERO PONS".split(
    " ",
  ),
  gaming: "APE BIGTIME BLZ ILV IMX YGG GMT SUPER GALA ACE XAI MAVIA HMSTR NOT SAND NXPC AXS".split(
    " ",
  ),
  meme: "CASHCAT DOGE HPOS kPEPE SHIA kSHIB kBONK MEME WIF PEOPLE MYRO kFLOKI BOME POPCAT TURBO BRETT MEW kNEIRO GOAT MOODENG PNUT CHILLGUY FARTCOIN SPX TRUMP MELANIA VINE JELLY TST PENGU YZY USELESS".split(
    " ",
  ),
};
