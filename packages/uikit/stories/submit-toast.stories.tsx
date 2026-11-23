import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import { Toaster } from "../src/ui/sonner";
import { submitToast, type SubmitToastTone } from "../src/ui/submit-toast";

const LATENCY_MS = 1200;

function fakeAck<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), LATENCY_MS));
}

function submitWithTone(tone: SubmitToastTone, message: string) {
  void submitToast({
    loading: "Submitting order",
    run: () => fakeAck({ tone, message }),
    resolve: (result) => result,
  });
}

function submitAndThrow() {
  void submitToast({
    loading: "Submitting order",
    run: () => fakeAck(null).then(() => Promise.reject(new Error("Network request failed"))),
    resolve: () => ({ tone: "success", message: "Order placed" }),
  });
}

function submitAndSilence() {
  void submitToast({
    loading: "Waiting for signature",
    run: () => fakeAck(null).then(() => Promise.reject(new Error("User rejected"))),
    resolve: () => ({ tone: "success", message: "Order placed" }),
    resolveError: () => null,
  });
}

const meta: Meta = {
  title: "BASE COMPONENTS/SubmitToast",
};

export default meta;
type Story = StoryObj;

export const Lifecycle: Story = {
  render: () => (
    <div className="flex flex-wrap gap-2">
      <Toaster />
      <Button variant="secondary" onClick={() => submitWithTone("success", "Order placed")}>
        Success
      </Button>
      <Button variant="secondary" onClick={() => submitWithTone("warning", "Partially filled")}>
        Warning
      </Button>
      <Button variant="secondary" onClick={() => submitWithTone("error", "Insufficient margin")}>
        Logical error
      </Button>
      <Button variant="secondary" onClick={submitAndThrow}>
        Thrown error
      </Button>
      <Button variant="secondary" onClick={submitAndSilence}>
        Silent dismiss
      </Button>
    </div>
  ),
};
