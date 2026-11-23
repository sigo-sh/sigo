-- phase: expand
-- 运营台登录端点的应用层限流计数（ADR-0369 §8，SIG-263）：`otp/start` 单 IP 每 10 分钟固定窗口 5 次。
-- 为什么在 Worker 里数而不配 Cloudflare Rate Limiting Rules：`sigla.pro` 是 Free plan，`http_ratelimit` 阶段
-- 只允许 1 条规则，已被 SIGLA-2444 的 webhook 规则占用（API 回 50001: 2 out of 1）。规则不能共用（阈值无法分离），
-- 故限流下沉到 Worker，计数落 D1（跨请求 / 跨 isolate 一致，不是内存窗口）。
--
-- `bucket` = IP 地址的 SHA-256（不存明文 IP）；`window_start` 是窗口起点（10 分钟对齐），换窗时 hits 归 1。
-- 旧窗口的行由写路径同批清掉（> 1 天），表大小只与最近活跃 IP 数同阶。
CREATE TABLE ops_auth_throttle (
  bucket TEXT NOT NULL PRIMARY KEY CHECK (length(bucket) = 64 AND bucket NOT GLOB '*[^0-9a-f]*'),
  window_start TEXT NOT NULL,
  hits INTEGER NOT NULL CHECK (hits >= 0)
);

CREATE INDEX ops_auth_throttle_by_window ON ops_auth_throttle (window_start);
