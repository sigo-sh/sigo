# Market Icons on Cloudflare R2

SIGLA-20 的生产资产独立于 web/server 部署：公开读、受控写，不把 R2 binding 注入任一运行时。

## 固定拓扑

- Bucket：`sigla-market-assets`（Standard storage）
- Custom domain：`assets.sigla.pro`
- Manifest：`https://assets.sigla.pro/market-icons/v1/manifest.json`
- 图片：`https://assets.sigla.pro/market-icons/v1/assets/<assetLogoId>-<sha256前12位>.png`
- `r2.dev`：只允许临时验收；生产关闭
- 公开能力：仅 GET/HEAD，不提供目录索引；写入只允许 Cloudflare CI/运维凭据

图片 URL 是内容寻址且长期不变；manifest URL 固定，通过它切换当前映射。客户端只消费 manifest 中经过人工批准的协议身份，不按 symbol 猜测。

## 运维目录

资产与工具独立放在 `/Users/jojo/Documents/SiglaOps/market-icons/`，不属于 Sigla 仓库。现有 `catalog.csv.hlMarket` 是候选脚本的 symbol 猜测，流水线故意完全不读取。

## 本地审核与构建

```bash
cd /Users/jojo/Documents/SiglaOps/market-icons/tools
pnpm review
```

命令会从 Hyperliquid mainnet/testnet 的 `meta`、`spotMeta`、`perpDexs` 枚举当前身份，生成 `../work/market-icons/identity-review.csv`。人工逐行填写：

- `status=approved`
- `assetLogoId`：采购目录中的唯一资源 ID
- `verifiedBy`：审核人
- `verifiedAt`：ISO 8601 时间

`candidateAssetLogoIds` 只用于缩小查找范围，绝不是批准依据。原生 perp 身份是完整 `coin`，HIP-3 是完整 `dex:coin`，spot 是 base token `tokenId`。

```bash
pnpm build
```

构建器只接纳字段完整的 `approved` 行，检查重复身份和源文件，再输出 `../work/market-icons/release/`：

- 所有图片标准化为透明画布 192×192 PNG
- SHA-256 内容哈希进入文件名和 manifest
- 一个已确认资产可被多个协议身份复用
- 未审核、歧义、缺图资源不进入发布物，客户端继续显示生成头像

## 首次 Cloudflare 配置

在持有目标 zone 权限的运维环境执行：

```bash
pnpm exec wrangler r2 bucket create sigla-market-assets
pnpm exec wrangler r2 bucket domain add sigla-market-assets \
  --domain assets.sigla.pro \
  --zone-id <SIGLA_PRO_ZONE_ID> \
  --min-tls 1.2
```

随后在 Cloudflare Dashboard：

1. 确认 `assets.sigla.pro` 已连接此 bucket，并关闭 Public Development URL (`r2.dev`)。
2. CORS 只允许 `GET`、`HEAD`；`AllowedOrigins` 使用 `*`，不允许请求凭据，`MaxAgeSeconds=86400`。
3. 为 `/market-icons/v1/assets/*` 启用 Cache Everything，遵守对象的 immutable cache header。
4. 为 `/market-icons/v1/manifest.json` 启用 Cache Everything，Edge TTL 5 分钟。R2 对 JSON 默认不会自动缓存，这条 Cache Rule 不可省略。
5. R2 API token 只授予该 bucket 的 Object Read & Write；不要给客户端或应用运行时。

## 发布顺序

```bash
pnpm publish -- --bucket sigla-market-assets
```

发布器先上传全部哈希图片（`Cache-Control: public, max-age=31536000, immutable`），最后替换 manifest（`Cache-Control: public, max-age=300`），随后从 custom domain 回读验证。旧哈希图片保留，以保证回滚和仍持有旧 manifest 的客户端不破图。

发布后抽查：

```bash
curl -I https://assets.sigla.pro/market-icons/v1/manifest.json
curl -I https://assets.sigla.pro/market-icons/v1/assets/<manifest中的文件名>
```

根路径和不存在的 key 不应返回对象清单；manifest 404、JSON 校验失败、身份缺失或图片加载失败时，两壳都必须立即保留生成头像。
