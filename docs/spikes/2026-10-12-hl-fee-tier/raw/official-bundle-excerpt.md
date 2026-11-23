# 官方 Fee Schedule 判档 / 折扣公式原文摘录（2026-10-12）

抓取：`curl -A <Chrome UA> https://app.hyperliquid-testnet.xyz/` → `assets/config-B9nbF9py.js`（含 `userFees` zod schema 与 Fee Schedule 弹窗）。

```js
// 14D 加权量 / maker 占比：对 dailyUserVlm.slice(0,-1)（去掉最后一行 = 当日未结束行）直接求和
function L8(e){let t=0,n=0,r=0;for(let i of e)t+=i.exchange,n+=i.userCross,r+=i.userAdd;return[r/t,r+n]}
//   [makerShare, weightedVolume]；客户端不对 spot 再乘 2

// 档位表每格 = 基准价 × (1 − 所选 staking 折扣)；默认所选 = activeStakingDiscount 所在档
function HQ(e,t){let n=e*(1-t);return{value:n,element:`${B3(n*100,4)}%`}}
// m = stakingDiscountTiers.filter(e => e.bpsOfMaxSupply <= active.bpsOfMaxSupply).map((e,t)=>({tier:e,index:t})).reverse()[0]?.index ?? 0

// vip 档高亮：Tier 0 = ee <= vip[0].ntlCutoff；Tier t+1 = ee > vip[t].ntlCutoff && ee <= vip[t+1].ntlCutoff
// mm 档高亮：A > mm[t].makerFractionCutoff && A <= mm[t+1].makerFractionCutoff
// Tier 0 展示 `≤ $<vip[0].ntlCutoff>`，其余 `> $<cutoff>`；mm 返佣展示 e.add*100 取 3 位小数，**不叠 staking 折扣**
```
