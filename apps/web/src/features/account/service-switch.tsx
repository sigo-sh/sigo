import { readServiceAddress } from "@sigo/relay/contract";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";

import { Button, FieldError, Input, Label } from "../../ui/index.ts";
import { probeService, type ServiceProbe } from "./account-api.ts";
import { leaveApp } from "./page-location.ts";
import { isOfficial, officialService, serviceHome } from "./service-choice.ts";

// WebPair 画板底部的「服务器 · 官方 / 使用自建服务器」：填地址 → 读 `/.well-known/sigo` 校验
// → 通过才跳到那台服务的登录页；不通过时留在原服务并说明原因。

export type ServiceProblem = Extract<ServiceProbe, { ok: false }>;

/** 填错服务地址或服务配错时给用户看的原因。 */
export function serviceProblemMessage(problem: ServiceProblem, address?: URL): ReactNode {
  switch (problem.reason) {
    case "invalid_address":
      return "服务地址要用 https:// 开头，不带路径。";
    case "unreachable":
      return "连不上这个地址，请检查地址和网络。";
    case "not_sigo":
      return "这个地址不是 Sigo 服务。";
    case "unsupported_version":
      return "这台服务器的版本比本网页新，请刷新页面后重试。";
    case "origin_mismatch":
      return `这台服务器声明的地址是 ${new URL(problem.declared).host}，与填写的不一致。请检查它的 SIGO_SERVICE_ORIGIN。`;
    case "web_not_allowed": {
      const web = new URL(problem.web);
      return (
        <>
          这台服务器只允许从 {web.host} 登录。{" "}
          {address && <a href={serviceHome(address, web.origin)}>去 {web.host} 登录</a>}
        </>
      );
    }
    case "no_providers":
      return "这台服务器还没有配置登录方式。";
  }
}

async function switchTo(input: string): Promise<{ address?: URL; problem?: ServiceProblem }> {
  const address = readServiceAddress(input);
  if (!address) return { problem: { ok: false, reason: "invalid_address" } };
  const probe = await probeService(address);
  if (!probe.ok) return { address, problem: probe };
  leaveApp(serviceHome(address));
  return { address };
}

function ServiceForm({ onCancel }: { onCancel: () => void }) {
  const attempt = useMutation({ mutationFn: switchTo });
  const problem = attempt.data?.problem;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget).get("service");
    attempt.mutate(typeof input === "string" ? input : "");
  }
  return (
    <form onSubmit={submit} className="flex w-full max-w-90 flex-col gap-2 text-left">
      <Label htmlFor="service-address">服务地址</Label>
      <Input
        id="service-address"
        name="service"
        type="text"
        inputMode="url"
        autoComplete="url"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="relay.example.com"
        required
        autoFocus
      />
      {problem && <FieldError>{serviceProblemMessage(problem, attempt.data?.address)}</FieldError>}
      {attempt.isError && <FieldError>连不上这个地址，请检查地址和网络。</FieldError>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" variant="primary" disabled={attempt.isPending}>
          连接
        </Button>
      </div>
    </form>
  );
}

/** 登录页底部：当前服务器与切换入口。 */
export function ServiceFooter({ service }: { service: URL }) {
  const [editing, setEditing] = useState(false);
  const official = isOfficial(service);
  return (
    <footer className="flex flex-col items-center gap-3 p-5 text-body-sm text-muted-foreground">
      <span className="flex flex-wrap items-center justify-center gap-1.5">
        服务器 · {official ? "官方" : service.host}
        {!editing && (
          <Button type="button" variant="link" size="small" onClick={() => setEditing(true)}>
            {official ? "使用自建服务器" : "更换服务器"}
          </Button>
        )}
        {!official && officialService && (
          <a href={serviceHome(officialService)} className="no-underline">
            切回官方
          </a>
        )}
      </span>
      {editing && <ServiceForm onCancel={() => setEditing(false)} />}
    </footer>
  );
}
