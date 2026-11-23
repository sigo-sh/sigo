// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { configurePredictionDeviceStorage } from "./configurePredictionDeviceStorage";
import { eventFavoritesStore } from "./eventFavorites";

describe("eventFavoritesStore", () => {
  beforeEach(async () => {
    localStorage.clear();
    await configurePredictionDeviceStorage(localStorage);
    eventFavoritesStore.setState({ favorites: [] });
  });

  it("toggle 首次加入收藏", () => {
    eventFavoritesStore.getState().toggle("evt-1");
    expect(eventFavoritesStore.getState().favorites).toEqual(["evt-1"]);
  });

  it("toggle 再次移除（二元切换）", () => {
    eventFavoritesStore.getState().toggle("evt-1");
    eventFavoritesStore.getState().toggle("evt-1");
    expect(eventFavoritesStore.getState().favorites).toEqual([]);
  });

  it("多个 event 独立收藏、保序", () => {
    eventFavoritesStore.getState().toggle("evt-1");
    eventFavoritesStore.getState().toggle("evt-2");
    eventFavoritesStore.getState().toggle("evt-1");
    expect(eventFavoritesStore.getState().favorites).toEqual(["evt-2"]);
  });

  it("持久化到 localStorage（刷新后保留）", () => {
    eventFavoritesStore.getState().toggle("evt-9");
    const raw = localStorage.getItem("prediction-event-favorites");
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw as string).state.favorites).toEqual(["evt-9"]);
  });
});
