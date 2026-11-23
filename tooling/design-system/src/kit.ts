// 卡片声明 → 两处产物（ADR-0228 决策 2、3）：DS artifact 的组件卡 preview.html，与 canvas Web kit 页的板。
import { CARD_GROUPS, cardsOfGroup, type CardGroup, type ComponentCard } from "./cards";
import { BOARD_WIDTH, boardHeight } from "./kit-layout";
import { HANDWRITTEN_KIT_BOARDS, KIT_MARKER, MARKER_PREFIX, sha256 } from "./kit-marker.mjs";

// 标记与手写板名单与 scripts/design-lint.mjs 共用同一份（kit-marker.mjs）
export { HANDWRITTEN_KIT_BOARDS, KIT_MARKER };

export type KitTheme = "web-dark" | "web-light";
export const KIT_THEMES: readonly KitTheme[] = ["web-dark", "web-light"];

/** Web kit 页在 canvas.json 里的 page id / 名称 */
export const KIT_PAGE = { id: "web-kit", name: "Web kit" } as const;

/** 板文件名：web-kit-<group>.dc.html（dark）/ web-kit-<group>-light.dc.html */
export const kitBoardFile = (group: CardGroup, theme: KitTheme) =>
  `web-kit-${group.toLowerCase()}${theme === "web-light" ? "-light" : ""}.dc.html`;

export const kitBoardTitle = (group: CardGroup, theme: KitTheme) =>
  `Web kit · ${group} · ${theme === "web-light" ? "Light" : "Dark"}`;

/** DS artifact 的组件卡：第 1 行 `@dsCard` 头，之后一个根元素 + 一个 script（帧里没有 Babel，不写 JSX）。 */
export function renderDsPreview(card: ComponentCard): string {
  return `<!-- @dsCard group="${card.group}" height=${card.height + 32} -->
<div id="root"></div>
<script>
  ReactDOM.createRoot(document.getElementById("root")).render(
    React.createElement(window.Sigla.KitCard, { name: ${JSON.stringify(card.name)} }),
  );
</script>
`;
}

/** canvas Web kit 板：只有一个 `<x-import>` 实例；首行生成标记带正文 sha256，design:lint 据此拒手改。 */
export function renderKitBoard(
  group: CardGroup,
  theme: KitTheme,
  cards: readonly ComponentCard[],
): string {
  const height = boardHeight(cardsOfGroup(cards, group).map((c) => c.height));
  const props = JSON.stringify({ $preview: { width: BOARD_WIDTH, height } });
  const body = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${kitBoardTitle(group, theme)}</title>
    <script src="./support.js"></script>
    <link rel="stylesheet" href="ds/berth/tokens.css" />
    <link rel="stylesheet" href="ds/berth/components/bundle.css" />
    <script src="ds/berth/components/bundle.js"></script>
  </head>
  <body>
    <x-dc>
      <helmet>
        <style>
          html,
          body {
            margin: 0;
            padding: 0;
          }
          body {
            font-family: var(--font-sans);
            -webkit-font-smoothing: antialiased;
          }
        </style>
      </helmet>
      <x-import component-from-global-scope="Berth.KitGroup" group="${group}" theme="${theme}" hint-size="${BOARD_WIDTH}px,${height}px"></x-import>
    </x-dc>
    <script type="text/x-dc" data-dc-script data-props='${props}'>
      class Component extends DCLogic {
        renderVals() {
          return {};
        }
      }
    </script>
  </body>
</html>
`;
  return `${MARKER_PREFIX}sha256=${sha256(body)} 由 tooling/design-system 从 *.card.tsx 生成（ADR-0228），不要在 canvas 上手改 -->\n${body}`;
}

/** 全部 Web kit 板：文件名 → 内容；没有卡的分组不出板。 */
export function renderKitBoards(cards: readonly ComponentCard[]) {
  const boards = new Map<
    string,
    { group: CardGroup; theme: KitTheme; html: string; height: number }
  >();
  for (const group of CARD_GROUPS) {
    const list = cardsOfGroup(cards, group);
    if (list.length === 0) continue;
    for (const theme of KIT_THEMES) {
      boards.set(kitBoardFile(group, theme), {
        group,
        theme,
        html: renderKitBoard(group, theme, cards),
        height: boardHeight(list.map((c) => c.height)),
      });
    }
  }
  return boards;
}
