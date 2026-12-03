---
id: 0016
title: 别的设备输入后保留本机草稿
group: 回复与接管
date: 2026-11
---

# 0016 Keep the local draft after another device's input

## Context

After another device types, this device may still have an unsent draft.

## Decision

After another device types, an unsent draft on this device stays in the input box; sending it again switches back to this device's size. There is no either-or choice between "keep read-only" and "take back".

## Rationale

The original README did not list a rationale separately.

## Superseded decisions

Superseded: the either-or choice between "keep read-only" and "take back".

## Corresponding check rules

Pending checks: no automated check yet; relies on design review.
