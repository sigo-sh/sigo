// bot 头像几何：照抄判官稿 `design/project/MobileBotAvatar.dc.html`（canvas 1792992298-ec44，生成源
// tooling/design-canvas/src/gen_kit.py 的 `BOT_SHAPES`；色值在 `ui/foundation/fixedColors.ts` 的 `botAvatar`）。稿改了就整段重抄，不手调。
// viewBox 0 0 100 100；多边形靠同色 round-join 描边（`round`）磨圆角。s/tx/ty 是视觉面积归一（体 = translate(tx ty) scale(s)），
// ex/ey 是归一后的眼睛中心（眼睛不随体缩放）。
import type { BotAvatarShape } from "@sigla/bot";

export interface BotShapeGeometry {
  readonly d: string;
  readonly round: number;
  readonly s: number;
  readonly tx: number;
  readonly ty: number;
  readonly ex: number;
  readonly ey: number;
}

export const BOT_SHAPE_GEOMETRY: Readonly<Record<BotAvatarShape, BotShapeGeometry>> = {
  coin: {
    d: "M92.0 50.0L88.6 55.6L90.3 61.8L85.5 66.2L85.3 72.7L79.5 75.5L77.5 81.7L71.1 82.8L67.4 88.2L61.0 87.4L56.0 91.6L50.0 89.0L44.0 91.6L39.0 87.4L32.6 88.2L28.9 82.8L22.5 81.7L20.5 75.5L14.7 72.7L14.5 66.2L9.7 61.8L11.4 55.6L8.0 50.0L11.4 44.4L9.7 38.2L14.5 33.8L14.7 27.3L20.5 24.5L22.5 18.3L28.9 17.2L32.6 11.8L39.0 12.6L44.0 8.4L50.0 11.0L56.0 8.4L61.0 12.6L67.4 11.8L71.1 17.2L77.5 18.3L79.5 24.5L85.3 27.3L85.5 33.8L90.3 38.2L88.6 44.4Z",
    round: 3,
    s: 0.899,
    tx: 5.03,
    ty: 5.03,
    ex: 50,
    ey: 50,
  },
  candles: {
    d: "M18 22H40A10 10 0 0 1 50 32V70A10 10 0 0 1 40 80H18A10 10 0 0 1 8 70V32A10 10 0 0 1 18 22ZM29 6H29A4 4 0 0 1 33 10V24A4 4 0 0 1 29 28H29A4 4 0 0 1 25 24V10A4 4 0 0 1 29 6ZM29 74H29A4 4 0 0 1 33 78V91A4 4 0 0 1 29 95H29A4 4 0 0 1 25 91V78A4 4 0 0 1 29 74ZM67 42H83A9 9 0 0 1 92 51V65A9 9 0 0 1 83 74H67A9 9 0 0 1 58 65V51A9 9 0 0 1 67 42ZM75 28H75A4 4 0 0 1 79 32V42A4 4 0 0 1 75 46H75A4 4 0 0 1 71 42V32A4 4 0 0 1 75 28ZM75 70H75A4 4 0 0 1 79 74V84A4 4 0 0 1 75 88H75A4 4 0 0 1 71 84V74A4 4 0 0 1 75 70Z",
    round: 0,
    s: 1.034,
    tx: -1.69,
    ty: -2.2,
    ex: 28.3,
    ey: 50.5,
  },
  bull: {
    d: "M23 52a27 27 0 1 0 54 0a27 27 0 1 0 -54 0ZM43 60A15 15 0 0 0 28 75V75A15 15 0 0 0 43 90H57A15 15 0 0 0 72 75V75A15 15 0 0 0 57 60ZM36 36C26 40 12 38 8 24C4 40 14 52 32 52ZM68 52C86 52 96 40 92 24C88 38 74 40 64 36Z",
    round: 6,
    s: 1.005,
    tx: -0.27,
    ty: -7.31,
    ex: 50,
    ey: 45,
  },
  bear: {
    d: "M17 57a33 33 0 1 0 66 0a33 33 0 1 0 -66 0ZM10 28a13 13 0 1 0 26 0a13 13 0 1 0 -26 0ZM64 28a13 13 0 1 0 26 0a13 13 0 1 0 -26 0Z",
    round: 0,
    s: 1.022,
    tx: -1.11,
    ty: -3.67,
    ex: 50,
    ey: 54.6,
  },
  diamond: {
    d: "M30 20H70L90 42L50 88L10 42Z",
    round: 10,
    s: 1.018,
    tx: -0.88,
    ty: -4.95,
    ex: 50,
    ey: 39.8,
  },
  rocket: {
    d: "M50 5C66 18 69 34 69 50V60L88 80V92L69 82H31L12 92V80L31 60V50C31 34 34 18 50 5Z",
    round: 6,
    s: 0.989,
    tx: 0.54,
    ty: 2.02,
    ex: 50,
    ey: 51.5,
  },
  bolt: {
    d: "M62 2L14 56H46L38 98L88 40H56Z",
    round: 10,
    s: 0.92,
    tx: 3.08,
    ty: 4.0,
    ex: 50,
    ey: 48.2,
  },
  shield: {
    d: "M50 8L86 20V48C86 70 70 86 50 94C30 86 14 70 14 48V20Z",
    round: 8,
    s: 0.873,
    tx: 6.33,
    ty: 5.46,
    ex: 50,
    ey: 45.6,
  },
  bell: {
    d: "M50 12C30 12 22 30 22 48V62L12 76H88L78 62V48C78 30 70 12 50 12ZM41 84a9 9 0 1 0 18 0a9 9 0 1 0 -18 0ZM44 12a6 6 0 1 0 12 0a6 6 0 1 0 -12 0Z",
    round: 4,
    s: 1.011,
    tx: -0.55,
    ty: -0.04,
    ex: 50,
    ey: 47.5,
  },
  hourglass: {
    d: "M12 6H88V14L60 50L88 86V94H12V86L40 50L12 14Z",
    round: 10,
    s: 0.827,
    tx: 8.65,
    ty: 8.65,
    ex: 50,
    ey: 31,
  },
  pie: {
    d: "M46 54V16A38 38 0 1 0 84 54ZM54 46V10A36 36 0 0 1 90 46Z",
    round: 4,
    s: 0.929,
    tx: 4.47,
    ty: 2.62,
    ex: 41.6,
    ey: 60.2,
  },
  trend: {
    d: "M6.7 66.1L44.5 36.5L32.2 20.7L84.7 22.9L74.1 74.3L61.8 58.6L23.9 88.1Z",
    round: 10,
    s: 1.045,
    tx: 2.18,
    ty: -6.83,
    ex: 61,
    ey: 40.3,
  },
  whale: {
    d: "M6 60C6 40 24 32 44 32C64 32 80 44 80 60C80 76 64 86 44 86C24 86 6 78 6 60ZM68 64C76 56 80 46 80 36C74 32 69 26 68 18C75 20 81 24 84 29C87 22 93 18 100 17C98 26 93 32 88 35C88 47 84 58 76 68Z",
    round: 4,
    s: 0.958,
    tx: 0.17,
    ty: 0.65,
    ex: 34.7,
    ey: 54.3,
  },
  goldbar: {
    d: "M28 28H72L90 76H10Z",
    round: 10,
    s: 1.022,
    tx: -1.11,
    ty: -3.16,
    ex: 50,
    ey: 52,
  },
  coins: {
    d: "M10 40a26 26 0 1 0 52 0a26 26 0 1 0 -52 0ZM26 60a32 32 0 1 0 64 0a32 32 0 1 0 -64 0Z",
    round: 0,
    s: 1.016,
    tx: -0.82,
    ty: -3.87,
    ex: 58.1,
    ey: 57.1,
  },
};
