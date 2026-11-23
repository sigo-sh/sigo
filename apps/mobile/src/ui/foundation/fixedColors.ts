// 不随主题翻转的固定色（ADR-0185 决策 6，SIGLA-1606）——全仓 hex 字面量的两处色源之一（另一处是
// design-tokens 生成的 `platform/theme/palette.generated.ts`），由 `mobile-color/no-hex-color-literal` 闸放行。
//
// 判据：值在 light / dark 两档**相同**、且语义是「品牌 / 装饰 / 对外发布物」而非界面层级 ⇒ 进这里；
// 两档要镜像（文字 / 面 / 边 / 涨跌）⇒ 进 design-tokens，别塞进来（会破坏主题的镜像语义）。
// 新增一组固定色在这里加键并注明出处；调用点一律 `fixedColors.<组>`，不再就地写 hex。
export const fixedColors = {
  /** 排行榜前三名奖牌底 + 奖牌上的深色字（稿 screen-leaderboard.jsx `medal`，两档同值）。 */
  medal: {
    fills: { 1: "#FFD23F", 2: "#C4CCD6", 3: "#E08D3C" } as Readonly<Record<number, string>>,
    text: "#06120D",
  },
  /**
   * 资金网络标识圆点：Arbitrum 取 Arbitrum 品牌蓝；HyperEVM 取官方 app.hyperliquid.xyz logo 的 fill
   * （实测自其前端 bundle）。
   */
  networkDot: {
    arbitrum: "#28A0F0",
    hyperliquid: "#50D2C1",
  },
  /** 服务商品牌色（稿 `MobileProviderLogo`；其余服务商是单色标，跟前景色）。 */
  providerBrand: {
    deepseek: "#4D6BFE",
  },
  /**
   * 连接器官方标（连接器页身份标识，同服务商 logo：原色不跟主题）。
   * Gmail / Calendar / Drive / Telegram 取 Wikimedia 上的官方 SVG。
   * Notion 与 Hyperliquid 页眉标是单色，不进这里，渲染时跟前景色。
   */
  connectorBrand: {
    gmailBlue: "#4285f4",
    gmailGreen: "#34a853",
    gmailYellow: "#fbbc04",
    gmailRed: "#ea4335",
    gmailDarkRed: "#c5221f",
    driveBlue: "#0066da",
    driveGreen: "#00ac47",
    driveRed: "#ea4335",
    driveDarkGreen: "#00832d",
    driveLightBlue: "#2684fc",
    driveYellow: "#ffba00",
    calendarPaper: "#FFFFFF",
    calendarBlue: "#1A73E8",
    calendarRed: "#EA4335",
    calendarGreen: "#34A853",
    calendarLightBlue: "#4285F4",
    calendarDarkGreen: "#188038",
    calendarYellow: "#FBBC04",
    calendarNavy: "#1967D2",
    telegramStart: "#1d93d2",
    telegramEnd: "#38b0e3",
    telegramShadow: "#c8daea",
    telegramShade: "#a9c6d8",
    telegramPaper: "#ffffff",
  },
  /** 币种品牌色（移植自设计稿 icons.jsx COIN_COLORS），`Coin` 无远端 logo 时的头像底；未覆盖的 sym 走 `coinFallback`。 */
  coinBrand: {
    BTC: "#F7931A",
    ETH: "#627EEA",
    HYPE: "#38E0A1",
    SOL: "#14F195",
    XRP: "#23292F",
    DOGE: "#C2A633",
    SUI: "#4DA2FF",
    ARB: "#28A0F0",
    AVAX: "#E84142",
    LINK: "#2A5ADA",
    TIA: "#7B2BF9",
    WIF: "#C5A07A",
    SEI: "#9E1F19",
    OP: "#FF0420",
    PEPE: "#3D8B40",
    LTC: "#345D9D",
    USDC: "#2775CA",
  } as Readonly<Record<string, string>>,
  /** 设计稿 fallback（灰）。 */
  coinFallback: "#6B7280",
  /**
   * bot 头像色（稿 `MobileBotAvatar`，生成源 gen_kit.py 的 `BOT_COLORS`，两档同值）：`[填充, 眼睛]`。
   * 12 色 = Tailwind 500 档（顺序 = 选择器 2×6，暖 → 冷 → 中性）；眼睛默认白，白眼对比度不足 3:1 的浅填充换深色眼。
   * 全部形状都跟随色板。键与 `@sigla/bot` 的 `BOT_AVATAR_COLORS` 对齐，由 `screens/bot/BotAvatar` 里的类型守（ui 不依赖业务 context，SIG-152）。
   */
  botAvatar: {
    palette: {
      red: ["#ef4444", "#ffffff"],
      orange: ["#f97316", "#1f1a14"],
      amber: ["#fbbf24", "#1f1a14"],
      green: ["#22c55e", "#1f1a14"],
      teal: ["#14b8a6", "#1f1a14"],
      cyan: ["#06b6d4", "#1f1a14"],
      blue: ["#3b82f6", "#ffffff"],
      indigo: ["#6366f1", "#ffffff"],
      violet: ["#8b5cf6", "#ffffff"],
      fuchsia: ["#d946ef", "#ffffff"],
      pink: ["#ec4899", "#ffffff"],
      slate: ["#64748b", "#ffffff"],
    },
  },
  /** 预测市场多候选行 / 图例的区分色（设计稿 pred-data.jsx `PRED_PALETTE` 1:1）；取色规则见 `outcomeColor`。 */
  predictionSeries: [
    "#5B8DEF",
    "#F2A33C",
    "#EC6A9C",
    "#3FBF8F",
    "#B98BF7",
    "#E0655B",
    "#4CC7D6",
    "#C7A24A",
  ],
  /**
   * 分享卡专属**恒定色板**（ADR-0099 决策 1 在 mobile 侧的对应面）。
   *
   * 为什么不吃 App 主题：主题会整体翻转；分享卡是**对外发布物**，它离开本 App 后必须在任何人的时间线里
   * 长同一个样。故这里把 web `--share-card-*`（`packages/uikit/src/styles/theme.css`）的值逐条镜像过来，
   * 两壳导出的卡视觉同源。例外：末尾收款分享卡那几档（SIGLA-915）是 mobile 独有——web 不导出收款卡，
   * 没有对应 token；哪天 web 也导出，先把它们上提成 `--share-card-*` 再两边镜像。卡上的 QR 走 `QrCard`，
   * 码色不在这里。
   *
   * ⚠️ 谁想让这组值跟随 App 主题，就是把这张卡改回「持仓表的另一种渲染」——先推翻 ADR-0099。
   */
  shareCard: {
    background: "#0d1117", // --share-card：卡底，比 app 暗色底再沉一档
    foreground: "#f5f7fa", // --share-card-foreground：主文字 / 大号 ROE 中性档
    muted: "#8b97a8", // --share-card-muted：字段名（Entry Price / Mark Price）
    border: "#1f2831", // --share-card-border：卡内分隔与描边
    long: "#2ebd85", // --share-card-long：固定版涨绿（钉死不跟随主题）
    short: "#f6465d", // --share-card-short：固定版跌红（同上）
    brand: "#1fd6d6", // --share-card-brand：Sigla 海港青品牌位
    artLong: "rgba(46,189,133,0.22)", // --share-card-art-long：背景装饰（多头）
    artShort: "rgba(246,70,93,0.22)", // --share-card-art-short：背景装饰（空头）
    // ↓ 收款分享卡专用（SIGLA-915，mobile 独有、web 无对应 token：web 不导出收款卡）
    warning: "#f5a524", // 警示区标题 / 描边：全卡最醒目的一档
    warningSurface: "rgba(245,165,36,0.12)", // 警示区底
    testnetWatermark: "rgba(245,165,36,0.14)", // testnet 斜向水印（警示色的淡档）
  },
} as const;
