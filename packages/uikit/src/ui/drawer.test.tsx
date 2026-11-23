// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
} from "./drawer";

afterEach(cleanup);

describe("Drawer 嵌套", () => {
  it("内层关闭后外层仍打开并可操作", async () => {
    render(
      <Drawer defaultOpen>
        <DrawerContent>
          <DrawerTitle>Outer</DrawerTitle>
          <DrawerDescription>Outer description</DrawerDescription>
          <DrawerClose>Close outer</DrawerClose>
          <Drawer>
            <DrawerTrigger>Open inner</DrawerTrigger>
            <DrawerContent>
              <DrawerTitle>Inner</DrawerTitle>
              <DrawerDescription>Inner description</DrawerDescription>
              <DrawerClose>Close inner</DrawerClose>
            </DrawerContent>
          </Drawer>
        </DrawerContent>
      </Drawer>,
    );

    const outer = screen.getByRole("dialog", { name: "Outer" });
    fireEvent.click(screen.getByRole("button", { name: "Open inner" }));
    expect(screen.getByRole("dialog", { name: "Inner" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close inner" }));
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Inner" }).getAttribute("data-state")).toBe(
        "closed",
      ),
    );
    expect(outer.getAttribute("data-state")).toBe("open");
    fireEvent.click(outer.querySelector("[data-slot=drawer-close]")!);
    await waitFor(() => expect(outer.getAttribute("data-state")).toBe("closed"));
  });
});
