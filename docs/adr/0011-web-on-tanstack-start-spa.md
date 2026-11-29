---
status: accepted
---

# Web 改用 TanStack Start 的 SPA 模式，desktop 用协议直接托管

> 已被 [ADR-0014](./0014-one-environment-service-per-computer.md) 修订三处：「desktop 托管」中协议 handler 不再直接处理工作台接口，只把 `/api/…` 原样转给 Companion；「router context」不再按壳的种类（`desktop | browser`）区分，改为本机环境连接与 Host 两个正交维度；「`/api/` 保留前缀」里的 `/api/computers/$environmentId/*` 已删除，协议只服务本机，其他电脑由渲染进程经中继打开。其余各条仍有效。

Web 原本是 Vite + React，路由手写：页面全挂在 `/`，用查询串区分，模块加载时从 `location` 读出常量。迁移有两个目的，一是和 berth 统一技术栈，二是拿到类型化的文件路由。项目还在早期，所以一次性迁到 [TanStack Start](https://tanstack.com/start/latest)，同时按 Electron 最佳实践重做 desktop 的托管方式，不留兼容层，旧 URL 也不保留。

## 决定

- **只用 Start 的 SPA 模式**（`spa.enabled`）。构建产物是纯静态客户端，SPA 壳落在 `index.html`。不做运行时 SSR，不用 server functions 和 server routes，也不部署 Start 的 server 产物。构建期允许 Start 用 Node 预渲染这个壳。
- **一份产物两个壳用**：浏览器静态站、desktop 和 `tooling/tests` 夹具吃同一份 `dist`，`@sigo/web/assets` 指向它。不按壳分构建目标。
- **path 路由**：文件路由放在 `src/routes/`，开 `autoCodeSplitting`，`routeTree.gen.ts` 提交进仓库。所有 search params 用 zod `validateSearch` 校验。`service` 在根路由校验，用 `retainSearchParams` 带到每个链接上。电脑和终端用 path 段表示：`/computers/$environmentId/...`。桌面本机也用自己真实的 environmentId，没有 `local` 之类的特例段。设备码确认页是 `/device`，better-auth 的 verification URI 同步修改。
- **router context 承载壳与数据**：`createRootRouteWithContext` 注入壳的种类（`desktop | browser`）、桌面 bridge 和 `QueryClient`。认证和壳的守卫写在 `beforeLoad` 里，用 `redirect`。页面数据由 `loader` 调 `ensureQueryData` 预取，组件用 `useSuspenseQuery`。终端流、中继隧道这类长连接留在组件或 headless hook 里，不放进 loader。组件不再读取模块级的壳常量或 `location`。
- **目录**：`src/router.tsx` 放路由实例，`src/routes/` 只放路由定义，页面和逻辑放 `src/features/<领域>/`，`src/ui/` 不变。
- **desktop 托管**：`protocol.handle` 直接从 web 产物目录返回静态文件（带路径穿越校验）。`/api/` 以外找不到文件的 GET 一律回退 `index.html`。两个壳都用 browser history。工作台 API 也在 handler 里直接返回带流的 `Response`，删掉 127.0.0.1 私有监听和私有 token。
- **`/api/` 是唯一的保留前缀**：协议内的非页面路径全部放进 `/api/`。原来的 `/remote/<env>/api/*` 改成 `/api/computers/$environmentId/*`。路由树不许占用 `/api/`。

## 为什么不用 SSR 或 server functions

ADR-0002 要求 Web 站点和 Worker 分开托管，Worker 不下发前端代码。原因是中继一旦被攻破，就能替换持有设备密钥的脚本。SSR 和 server functions 都需要一个运行时来渲染、下发前端代码：放进 Worker 会违反这条边界；另起一个服务就多一个攻击面，还要单独设计信任模型。sigo 没有 SEO 需求，数据也都经账号服务和中继用 Bearer 取，SSR 带不来收益。

## 考虑过的方案

- **只用 TanStack Router**：类型化路由同样能拿到，但和 berth 的约定（Start 的插件、目录、SPA 壳构建）不一致。Start 在 SPA 模式下没有运行时成本，所以选 Start。
- **desktop 用 hash history 或 `file://`**：standard + secure 的自定义协议下，browser history 完全可用；`file://` 的同源规则太宽，也不符合 Electron 的安全建议。

## 后果

- React Compiler 仍按 ADR-0005 走 `@vitejs/plugin-react` 的 Oxc 原生编译，插件放在 `tanstackStart()` 之后。
- 以下几处跟着改，迁移时必须同步：`tooling/tests` 里托管 `apps/web/dist` 的夹具和用到的 URL、`verify-web`/`verify-desktop`/`e2e` 这几个 skill 里的路径和查询参数、README 里「从浏览器打开」一节的地址。
