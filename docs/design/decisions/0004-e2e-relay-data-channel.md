---
id: 0004
title: 数据通道：端到端加密 relay，能直连就直连
group: 连接与账号
date: 2026-11
---

# 0004 Data channel: end-to-end encrypted relay, direct connection when possible

## Context

Terminal data has to cross the network, and the relay should not see plaintext.

## Decision

The Companion connects outbound to the relay with end-to-end encryption; the relay forwards only ciphertext. When a direct connection can be established, it is upgraded automatically, transparently to the user.

## Rationale

The original README did not list a rationale separately.

## Superseded decisions

None.

## Corresponding check rules

Pending checks: no automated check yet; relies on design review.
