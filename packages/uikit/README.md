# @sigla/uikit

Sigla 前端 UI 组件库，基于 [shadcn/ui](https://ui.shadcn.com) + [Radix UI](https://www.radix-ui.com) + Tailwind CSS v4。

- **sigla-web 内的开发者无需关注发布流程**：monorepo 内通过 `workspace:*` 直连源码，改完即时生效，不需要 build 也不需要发版。
- **外部项目使用时需要发布**：例如 `agent-pro` 等独立仓库消费 uikit 时，必须先把最新版本发到 npm，对方再 `pnpm add @sigla/uikit@<version>`。

> **发布权限仅在 lorry 手中，需要发版请联系 lorry（@lorryrio）。**
pnpm publish --access public --no-git-checks
