# Routine webhook 边缘限流（WAF Rate Limiting，运营）

Routine 入站 webhook 三层限额的最外一层（ADR-0305 §7，SIGLA-2444）：按来源 IP 每 10 s 600 次，只作用于 hooks 主机名，TradingView 的出口 IP 豁免。
突发层（Worker `ratelimits`）与日量 / 队列层（所有者 DO）在代码里，见 `apps/bot/README.md`「Routine 入站 webhook」。

## 为什么豁免 TradingView

所有用户的 TradingView alert 都从同 4 个出口 IP 打进来；按 IP 限流会让 A 的量挡住 B。泄露 / 配错的洪水仍被突发层（每地址 10 / 60 s、每所有者
30 / 60 s）与日量层（每 Routine 每日 200）挡住。

TradingView 出口 IP（来源：<https://www.tradingview.com/support/solutions/43000529348-about-webhooks/>，2026-11-16 核对）：

```
52.89.214.238
34.212.75.30
54.218.53.128
52.32.178.7
```

TradingView 更换出口 IP 时只改下面 custom rule 的 IP 集合；不改 = 新 IP 也走 600 / 10 s，仍远高于正常 alert 频率，不会静默丢信号。

## Free 档的实现方式

zone `sigla.pro` 是 Free 档：Rate Limiting 只有 **1 条**规则，表达式只能用 Path / Verified Bot（不能按主机名、不能按 IP 排除），计数特征只有
IP，周期与封禁时长都只能 10 s（<https://developers.cloudflare.com/waf/rate-limiting-rules/>）。所以拆成两条：

| phase | 规则 | 作用 |
|---|---|---|
| `http_request_firewall_custom` | `skip` → phases `[http_ratelimit]`，表达式 `(http.host ne "hooks.testnet.sigla.pro") or (ip.src in {<4 个 IP>})` | 把作用域收窄到 hooks 主机名，并豁免 TradingView |
| `http_ratelimit` | `block`，`(http.request.uri.path wildcard "/*")`，`ip.src` + `cf.colo.id`，600 / 10 s，mitigation 10 s | 计数与拦截 |

custom rules 在 rate limiting 之前执行，所以除 hooks 主机名外的流量（bot / api / web / mainnet 各主机名）根本不进 rate limiting 阶段。

🔴 这两条是 **zone 级**的，mainnet 主机名也在同一个 zone。建立时 zone 上没有任何别的 custom / rate limiting 规则；以后别的票要在 zone 上加 rate
limiting，Free 档只有这 1 条名额，而且 skip 规则会让它对非 hooks 主机名失效——先改表达式再加。

## 当前状态（testnet）

- 建于 2026-11-16（SIGLA-2444）：custom ruleset `dc1222ccad1c41b380848a19e438456d`（rule `f9a2190574104e048f2b24eccd10c0bb`），
  ratelimit ruleset `6171c02c35594da4a19bf45b0b0529e0`（rule `94b072101d4049fd9f1cc5328b1f660d`）。
- 查看：

  ```bash
  env -u CLOUDFLARE_API_TOKEN cf rulesets account-rulesets phases get http_request_firewall_custom -z sigla.pro --profile default
  env -u CLOUDFLARE_API_TOKEN cf rulesets account-rulesets phases get http_ratelimit -z sigla.pro --profile default
  ```

## mainnet 开通（SIGLA-2450 清单项，先找大佬确认）

不另建规则，只把 `hooks.sigla.pro` 并进 skip 规则的作用域：

```
(not http.host in {"hooks.testnet.sigla.pro" "hooks.sigla.pro"}) or (ip.src in {52.89.214.238 34.212.75.30 54.218.53.128 52.32.178.7})
```

`phases update` 是**整条 entrypoint 覆盖**：先 `phases get` 拿全量 rules，改完整组写回，别只写一条把别的规则冲掉。

## 回滚

`phases update http_ratelimit --rules '[]'` 即停边缘限流（突发层与日量层不受影响）；custom ruleset 同理清空。
