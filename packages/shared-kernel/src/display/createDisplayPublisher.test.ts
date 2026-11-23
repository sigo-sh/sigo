import { afterEach, expect, it, vi } from "vitest";

import { createDisplayPublisher } from "../index";

afterEach(() => vi.useRealTimers());

it("完整快照默认及时发布，昂贵交付后突发只替换待发布画面且不重置首次截止", () => {
  vi.useFakeTimers();
  let clock = 0;
  const seen: number[] = [];
  const publisher = createDisplayPublisher(0, { now: () => clock });
  publisher.subscribe(() => {
    seen.push(publisher.getSnapshot());
    clock += 180;
  });
  publisher.publish(1);
  vi.advanceTimersByTime(0);
  expect(seen).toEqual([1]);
  publisher.publish(2);
  for (let value = 3; value <= 11; value++) {
    clock += 10;
    vi.advanceTimersByTime(10);
    publisher.publish(value);
  }
  expect(seen).toEqual([1]);
  expect(vi.getTimerCount()).toBe(1);
  clock += 10;
  vi.advanceTimersByTime(10);
  expect(seen).toEqual([1, 11]);
  expect(vi.getTimerCount()).toBe(0);
  publisher.dispose();
});

it("轻负载不设固定刷新频率，相同快照不通知", () => {
  vi.useFakeTimers();
  const publisher = createDisplayPublisher({ version: 0 });
  const observed: number[] = [];
  publisher.subscribe(() => observed.push(publisher.getSnapshot().version));
  for (let version = 1; version <= 30; version++) {
    publisher.publish({ version });
    vi.advanceTimersByTime(0);
  }
  publisher.publish(publisher.getSnapshot());
  expect(observed).toEqual(Array.from({ length: 30 }, (_, index) => index + 1));
  expect(vi.getTimerCount()).toBe(0);
  publisher.dispose();
});

it("即时编辑取代待发布画面，取消及销毁后旧任务不能恢复旧市场", () => {
  vi.useFakeTimers();
  let clock = 0;
  const publisher = createDisplayPublisher("initial", { now: () => clock });
  const observed: string[] = [];
  publisher.subscribe(() => {
    observed.push(publisher.getSnapshot());
    clock += 120;
  });
  publisher.publish("first");
  vi.advanceTimersByTime(0);
  publisher.publish("pending");
  publisher.publish("edit", true);
  expect(observed).toEqual(["first", "edit"]);
  expect(vi.getTimerCount()).toBe(0);
  publisher.publish("old-market");
  publisher.cancelPending();
  vi.runAllTimers();
  expect(publisher.getSnapshot()).toBe("edit");
  publisher.publish("disposed");
  publisher.dispose();
  publisher.publish("late", true);
  vi.runAllTimers();
  expect(observed).toEqual(["first", "edit"]);
});

it("订阅在通知中换绑不重复交付，也不会遗漏剩余消费者", () => {
  vi.useFakeTimers();
  const publisher = createDisplayPublisher(0);
  const seen: string[] = [];
  let detach: () => void = () => undefined;
  const listener = () => {
    seen.push("first");
    detach();
    detach = publisher.subscribe(listener);
  };
  detach = publisher.subscribe(listener);
  publisher.subscribe(() => seen.push("second"));
  publisher.publish(1);
  vi.advanceTimersByTime(0);
  expect(seen).toEqual(["first", "second"]);
  publisher.dispose();
});

it("同一任务内的多个完整展示只交付最新一份，为原生事件让出执行机会", () => {
  vi.useFakeTimers();
  const publisher = createDisplayPublisher(0);
  const seen: number[] = [];
  publisher.subscribe(() => seen.push(publisher.getSnapshot()));
  publisher.publish(1);
  publisher.publish(2);
  expect(seen).toEqual([]);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(0);
  expect(seen).toEqual([2]);
  publisher.dispose();
});
