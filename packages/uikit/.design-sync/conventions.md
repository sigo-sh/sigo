# Sigla UI Kit (@sigla/uikit) — how to build with it

A shadcn/ui + Radix + Tailwind v4 component library for a crypto/perps trading app. Dark-first, semantic-token styled. Every component below maps 1:1 to a real import your engineers ship.

## Imports — one component per subpath

Each component is a **subpath export**, not a barrel:

```tsx
import { Button } from "@sigla/uikit/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@sigla/uikit/ui/card";
import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";
import { LineChart, AreaChart, BarChart } from "@sigla/uikit/chart";
import { cn } from "@sigla/uikit"; // the class-merge helper (clsx + tailwind-merge)
```

The subpath is the kebab-case of the component file (Button → `ui/button`, DropdownMenu → `ui/dropdown-menu`, InputOTP → `ui/input-otp`). Charts live under `@sigla/uikit/chart`. Each component's exact import, props, and composed sub-parts are in its `.prompt.md` and `.d.ts` — read those before composing a component you haven't used.

## Theme — dark-first, no ThemeProvider component

There is **no ThemeProvider React component**. Theming is CSS-class + custom-property driven:

- **Dark is the product default.** Put `class="dark"` on a root ancestor (`<html>` or a wrapping `<div>`); `.dark` redefines the token custom properties and they cascade to everything inside — including portalled overlays (Dialog/Popover/Tooltip/DropdownMenu render to `document.body`, so scope `.dark` high enough, e.g. on `<html>`). `:root` (no `.dark`) is the light baseline.
- No provider or JS is needed for tokens to work — the stylesheet defines them. `LocaleProvider` (`@sigla/uikit/ui/locale-provider`) is only for the few i18n-aware components (e.g. SideBadge labels); everything else renders standalone.

## Styling idiom — Tailwind v4 utilities over shadcn semantic tokens

Style with **Tailwind utility classes bound to semantic token slots** — never hardcode hex. The slots (all real, all in the shipped stylesheet):

| Surface / text | Class family | Notes |
|---|---|---|
| Page / base | `bg-background` `text-foreground` | app canvas |
| Elevated surface | `bg-card` `text-card-foreground` | cards, panels |
| Overlay surface | `bg-popover` `text-popover-foreground` | popover/dropdown/tooltip (elevated above card) |
| Brand action | `bg-primary` `text-primary-foreground` | neutral — near-white in dark, near-black in light; primary buttons |
| Muted / subtle | `bg-fill-2` `text-muted-foreground` | secondary text, insets |
| Hover / selected | `bg-fill` `text-foreground` | |
| Chip | `bg-fill-2` `text-foreground` | |
| Danger | `bg-destructive` `text-destructive-foreground` | destructive actions |
| Lines / focus | `border-border` `ring-ring` | |

**Trading colors (Sigla-specific — use these, not generic green/red):**

| Class | Meaning | Value |
|---|---|---|
| `text-long` / `bg-long` | long / buy / price-up | 随用户配色档运行期解析（ADR-0139）；无偏好兜底 `#2ebd85` (dark) / `#00764f` (light) |
| `text-short` / `bg-short` | short / sell / price-down | 随用户配色档运行期解析（ADR-0139）；无偏好兜底 `#f6465d` (dark) / `#cd103d` (light) |
| `text-success` `text-warning` `text-info` | status | |

Prefer the domain components for trade UI: `BuyButton`/`SellButton` (`ui/buy-sell-button`) and `SideBadge` (`ui/side-badge`, renders BUY/SELL/LONG/SHORT pills) already carry the long/short palette — reach for `text-long`/`text-short` only for your own glue (numbers, PnL cells).

Spacing/sizing/radius use standard Tailwind (`gap-2`, `px-3`, `rounded-md`, `size-4`); radius tracks the `--radius` token.

## Where the truth lives

- `styles.css` (`@import`s `_ds_bundle.css`) carries every token as a CSS custom property (`--primary`, `--long`, `--background`, `--radius`, …) plus the compiled utilities — read it to see the exact token values and the light/`.dark` blocks.
- Per component: `<Name>.prompt.md` (usage + examples) and `<Name>.d.ts` (`<Name>Props` contract).

## One idiomatic snippet

```tsx
import { Card, CardHeader, CardTitle, CardContent } from "@sigla/uikit/ui/card";
import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";
import { SideBadge } from "@sigla/uikit/ui/side-badge";

export function PositionCard() {
  return (
    <Card className="w-80">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>BTC-USDT</CardTitle>
        <SideBadge side="LONG" />
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex justify-between text-sm">
          <span className="text-muted-foreground">Unrealized PnL</span>
          <span className="text-long tabular-nums">+412.50</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <BuyButton>Buy / Long</BuyButton>
          <SellButton>Sell / Short</SellButton>
        </div>
      </CardContent>
    </Card>
  );
}
```

Library components carry the control; your layout glue uses the semantic utilities (`text-muted-foreground`, `text-long`, `gap-2`) so it stays on-theme in both light and dark.
