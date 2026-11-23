/* eslint-disable no-console -- 一次性构建脚本，需向终端打印产物进度 */
// 底部 NativeTabs 的 Android 图标资源生成脚本（SIGLA-942 / ADR-0157 §3；SIGLA-2081 去 markets / explore、加 search）。
//
// 源 = 下方 `ICONS` 表（path 1:1 照抄稿 `icons.jsx`，原先住在 `src/ui/primitives/nav-icons/NavIcons.tsx` 的 SVG 渲染件）。
// 产物 `drawable/*.xml`（vector drawable）提交进 `assets/tab-icons/`，由 `plugins/withTabIcons.js` 在 prebuild 时
// 拷进原生工程 → `Trigger.Icon drawable`，由系统按 tint 着色（Android 只有 drawable 能被系统着色，官方文档写明图片按原色渲染）。
// iOS 自 SIGLA-1692（ADR-0203 决策 8）起用 SF Symbols（`TabsLayout.tsx` 的 `sf`），不再出 xcasset。
//
// 每个图标出 default / selected 两档：描边 1.6 / 1.9，对齐稿的选中加粗。
// 改图标后重跑：node scripts/gen-tab-icons.mjs，再 `expo prebuild` 重编 native。
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outRoot = join(here, "..", "assets", "tab-icons");

// viewBox 24×24。只准 `<path>`：vector drawable 没有 rect / circle，稿里的圆角矩形已手工展开成 path。
// 字符串 = 描边 path；`{ fill }` = 实心无描边 path（bot 的两只眼睛）。
const ICONS = {
  // 原 `NavIcons.tsx` 的 `BotIcon` 字形（SIGLA-1654：Bot 取代 Home 成为第 1 格）
  bot: [
    // <rect x=5 y=8 w=14 h=11 rx=3.2>
    "M8.2 8h7.6a3.2 3.2 0 0 1 3.2 3.2v4.6a3.2 3.2 0 0 1-3.2 3.2H8.2A3.2 3.2 0 0 1 5 15.8v-4.6A3.2 3.2 0 0 1 8.2 8z",
    "M12 5.2V8",
    // <circle cx=12 cy=4.1 r=1.1>
    "M13.1 4.1a1.1 1.1 0 1 1-2.2 0a1.1 1.1 0 1 1 2.2 0z",
    "M2.6 12v3M21.4 12v3",
    // 眼睛 <circle r=1.25>，实心
    { fill: "M10.85 13.2a1.25 1.25 0 1 1-2.5 0a1.25 1.25 0 1 1 2.5 0z" },
    { fill: "M15.65 13.2a1.25 1.25 0 1 1-2.5 0a1.25 1.25 0 1 1 2.5 0z" },
    "M10 16.4h4",
  ],
  trade: [
    "M7 4v4M7 14v6M17 4v6M17 16v4",
    // <rect x=4.5 y=8 w=5 h=6 rx=1>
    "M5.5 8h3a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z",
    // <rect x=14.5 y=10 w=5 h=6 rx=1>
    "M15.5 10h3a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z",
  ],
  prediction: [
    "M12 4v16M7 20h10M5 8h14",
    "M5 8l-2.4 4.8a2.4 2.4 0 0 0 4.8 0z",
    "M19 8l-2.4 4.8a2.4 2.4 0 0 0 4.8 0z",
  ],
  portfolio: ["M21 12a9 9 0 1 1-9-9v9z", "M14 3.5A9 9 0 0 1 20.5 10H14z"],
  // 底栏搜索钮的 Android 退化形态（SIGLA-2081，iOS 走系统 search 角色）：放大镜 <circle cx=11 cy=11 r=6.5> + 柄
  search: ["M17.5 11a6.5 6.5 0 1 1-13 0a6.5 6.5 0 1 1 13 0z", "M15.8 15.8L20 20"],
};

const VARIANTS = [
  { suffix: "", strokeWidth: 1.6 },
  { suffix: "-selected", strokeWidth: 1.9 },
];

function vectorDrawable(paths, strokeWidth) {
  const body = paths
    .map((d) =>
      typeof d === "string"
        ? `  <path\n    android:pathData="${d}"\n    android:fillColor="#00000000"\n    android:strokeColor="#FF000000"\n    android:strokeWidth="${strokeWidth}"\n    android:strokeLineCap="round"\n    android:strokeLineJoin="round" />`
        : `  <path\n    android:pathData="${d.fill}"\n    android:fillColor="#FF000000" />`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- 生成物：scripts/gen-tab-icons.mjs，勿手改 -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
  android:width="24dp"
  android:height="24dp"
  android:viewportWidth="24"
  android:viewportHeight="24">
${body}
</vector>
`;
}

rmSync(outRoot, { recursive: true, force: true });
mkdirSync(join(outRoot, "drawable"), { recursive: true });

for (const [name, paths] of Object.entries(ICONS)) {
  for (const { suffix, strokeWidth } of VARIANTS) {
    // `TabsLayout.tsx` 按 tab name 拼同一规则；Android 资源名只准小写 + 下划线 ⇒ `tab_bot_selected`。
    const androidName = `tab_${name}${suffix.replaceAll("-", "_")}`;

    writeFileSync(
      join(outRoot, "drawable", `${androidName}.xml`),
      vectorDrawable(paths, strokeWidth),
    );
    console.log("✓", androidName);
  }
}
/* eslint-enable no-console -- 与文件头 disable 配对 */
