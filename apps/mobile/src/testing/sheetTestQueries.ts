// Explore 各面 sheet / 屏组件测试共用的 test-renderer 查询与交互小工具——按 testID 取节点、触发 props 回调（壳级测试设施，不进运行时）。
import { act } from "react";
import type { Root, TestInstance } from "test-renderer";

/** 一次可由测试手动结算的写动作。 */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

export function textContent(element: TestInstance): string {
  return element.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

export function find(renderer: Root, testID: string): TestInstance[] {
  return renderer.container.queryAll((element) => element.props.testID === testID);
}

export function get(renderer: Root, testID: string): TestInstance {
  const [match, ...rest] = find(renderer, testID);
  if (match === undefined || rest.length > 0) {
    throw new Error(
      `Expected one testID ${testID}, received ${String(find(renderer, testID).length)}`,
    );
  }
  return match;
}

export function text(renderer: Root, testID: string): string {
  return textContent(get(renderer, testID));
}

/** 触发回调后让出一拍，提交链上的 promise 在 act 内落地。 */
async function fire(callback: () => unknown): Promise<void> {
  await act(async () => {
    callback();
    await Promise.resolve();
  });
}

export async function press(renderer: Root, testID: string) {
  await fire(() => (get(renderer, testID).props as { onPress: () => void }).onPress());
}

export async function type(renderer: Root, testID: string, value: string) {
  await fire(() =>
    (get(renderer, testID).props as { onChangeText: (text: string) => void }).onChangeText(value),
  );
}

export function amount(renderer: Root, testID: string): string {
  return String(get(renderer, testID).props.value);
}

export function disabled(renderer: Root, testID: string): boolean {
  return (get(renderer, testID).props as { disabled?: boolean }).disabled === true;
}
