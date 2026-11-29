import { act, renderHook } from "@testing-library/react";
import { expect, test } from "vitest";

import { useFocusReturn } from "./focus-return.ts";

// SIGO-195 review A3：工作树弹窗没有 DialogTrigger，打开方要自己记录并在取消时归还焦点。

test("打开前记录焦点，取消时还回去", async () => {
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  const { result } = renderHook(() => useFocusReturn());

  act(() => result.current.capture());
  // 弹窗抢走焦点。
  (document.activeElement as HTMLElement | null)?.blur();
  expect(document.activeElement).toBe(document.body);

  act(() => result.current.restore());
  await act(async () => new Promise<void>((done) => requestAnimationFrame(() => done())));
  expect(document.activeElement).toBe(opener);
  opener.remove();
});

test("进入新页面时忘记打开方，不再把焦点还回去", async () => {
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  const { result } = renderHook(() => useFocusReturn());

  act(() => result.current.capture());
  act(() => result.current.forget());
  opener.blur();
  act(() => result.current.restore());
  await act(async () => new Promise<void>((done) => requestAnimationFrame(() => done())));
  expect(document.activeElement).toBe(document.body);
  opener.remove();
});
