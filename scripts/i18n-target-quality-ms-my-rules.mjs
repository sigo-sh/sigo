// ms-MY 译文质量规则。术语判官：`docs/localization/reviews/ms-MY.md` 的 terminology baseline。
// 规则形状见 `i18n-target-quality-locale-rules.mjs` 顶部的注释。
export const RULES = {
  label: "Malay",
  neverTranslate: [
    "Arbitrum",
    "Polygon",
    "Ethereum",
    "Apple",
    "Google",
    "TradingView",
    "USDC.e",
    "USDT",
    "PnL",
    "TP/SL",
    "TWAP",
    "APR",
    "TVL",
    "Spot",
    "Perps",
    "Perp",
    "Long",
    "Short",
    "Vault",
    "Builder",
    "API",
    "Maker",
    "Taker",
    "Post Only",
    "Reduce Only",
    "Cross",
    "Isolated",
  ],
  forbiddenTerms: [
    "HIDUP",
    "Hidup",
    "hidup",
    "tempahan",
    {
      // SIGLA-526 回归：`Order confirmation` 曾被读成 `Pesan`（消息）。词边界是必须的——
      // 马来语里 `Pesanan`（order 的正解）以它开头，裸子串会把正解一起打死。
      // `whenSource` 同 id-ID：`Pesan`（消息 / 嘱咐）本身是常用马来语词。
      pattern: /\bPesan\b/i,
      whenSource: /\border(?:s|ed|ing)?\b/i,
      reason: "Pesan 意为「消息」，不是交易 order",
    },
    "pencairan",
    "peti besi",
    "gudang",
    "tuil",
    "yuran pembina",
    "dompet agen",
    "dompet master",
    "jambatan",
    {
      // SIGLA-526 在 ms 里发现的印尼语借词；马来语作 tetingkap。写成正则是因为 catalog 里
      // 它出现在标题式大写的 `Jendela Terapung` 里，字面量子串是大小写敏感的、抓不到。
      pattern: /\bjendela\b/i,
      reason: "jendela 是印尼语；马来语作 tetingkap",
    },
    {
      // 印尼语词形混进马来语 catalog。**只收两语真正分叉的词**：`transfer` / `mode` /
      // `browser` / `email` / `minimal` / `waktu` 在马来语（与英语）里同样成立，早先把它们
      // 一起列进来，结果是几条尚未送翻、`msgstr` 逐字等于英文的条目被判成「印尼语」。
      pattern:
        /\b(?:akun|uang|biaya|saldo|aktivitas|probabilitas|performa|fitur|koneksi|dukungan|jembatan|pemicu|rasio|persyaratan|estimasi|menit|otomatis|konfirmasi|verifikasi|agen|eksternal|batas|olahraga|populer|penarikan|sebagian|berbeda|bisa|perangkat|terdeteksi|pribadi|tingkat|deposan|diperkirakan)\b/i,
      onStripped: true,
      reason: "印尼语词形混进马来语 catalog",
    },
  ],
  foreignScript: /[぀-ヿ㐀-鿿Ѐ-ӿ฀-๿가-힯]|�/u,
  minimumLengthRatio: 0.62,
  terminologyPairs: [
    {
      source: /\bwallet\b/i,
      reject: /dompet (?:agen|master)|beg tangan|dompet duit/i,
      reason: "wallet 角色名 = Dompet API / utama",
    },
    { source: /\border\b/i, reject: /tempahan/i, reason: "order = Pesanan，不是预订 tempahan" },
    {
      source: /\b(?:fill|filled|fills)\b/i,
      reject: /mengisi|isian/i,
      reason: "fill = Pelaksanaan",
    },
    {
      source: /\bfunding\b/i,
      reject: /pengumpulan dana|pembiayaan/i,
      reason: "funding 留英文，不是募资 / 融资",
    },
    { source: /\bliquidat/i, reject: /pencairan|mencairkan/i, reason: "liquidation = Likuidasi" },
    { source: /\bleverage\b/i, reject: /tuil/i, reason: "leverage = Leveraj，不是撬棍" },
    { source: /\bvaults?\b/i, reject: /gudang|peti besi/i, reason: "Vault 留英文" },
    { source: /builder fee/i, reject: /yuran pembina/i, reason: "builder fee = Yuran Builder" },
    { source: /\bbridge\b/i, reject: /jambatan/i, reason: "Bridge 留英文（同 id / vi）" },
    {
      source: /\bhigh\b/i,
      unlessSource: /\blow\b/i,
      reject: /rendah/i,
      reason: "high / low 方向反了",
    },
    {
      source: /\blow\b/i,
      unlessSource: /\bhigh\b/i,
      reject: /tinggi/i,
      reason: "high / low 方向反了",
    },
  ],
  ambiguousCopy: [
    { context: "dialog-action", source: "Close", expected: "Tutup" },
    { context: "order-type", source: "Limit", expected: "Had" },
    { context: "order-type", source: "Market", expected: "Pasaran" },
    { context: "prediction-market-column", source: "Market", expected: "Pasaran" },
    { context: "prediction-market-filter", source: "Market", expected: "Pasaran" },
    { context: "trading-pair-column", source: "Market", expected: "Pasangan" },
    {
      context: "vault-deposit-capacity",
      source: "Closed",
      expected: "Tidak menerima deposit",
    },
    { context: "", source: "Buy / Long", expected: "Beli / Long" },
    { context: "", source: "Live", expected: "Langsung" },
    { context: "", source: "LIVE", expected: "LANGSUNG" },
    {
      context: "",
      source: "Market close",
      expected: "Tutup kedudukan pada harga pasaran",
    },
    { context: "", source: "Size", expected: "Saiz" },
    { context: "order-quantity", source: "Size", expected: "Saiz" },
    { context: "order-price", source: "Best", expected: "Harga terbaik" },
    { context: "position-action", source: "Close", expected: "Tutup kedudukan" },
    { context: "", source: "Last price", expected: "Harga terakhir" },
    { context: "", source: "Limit", expected: "Had" },
    { context: "", source: "Market", expected: "Pasaran" },
    {
      context: "",
      source: "Market close · {rounded}%",
      expected: "Tutup kedudukan pada harga pasaran · {rounded}%",
    },
  ],
};
