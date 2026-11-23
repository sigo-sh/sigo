import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import { toast, toastCompat, Toaster, useToast } from "../src/ui/sonner";

const DESCRIPTION =
  "Your payment of $29.99 has been processed. A receipt has been sent to your email address.";

const meta: Meta<typeof Toaster> = {
  title: "BASE COMPONENTS/Sonner",
  component: Toaster,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Toaster>;

export const AllTypes: Story = {
  render: () => (
    <div className="flex flex-col items-start gap-2">
      <Toaster />
      <Button variant="secondary" onClick={() => toast("Payment successful")}>
        Default
      </Button>
      <Button
        variant="secondary"
        onClick={() => toast("Payment successful", { description: DESCRIPTION })}
      >
        Default + Desc
      </Button>
      <Button variant="secondary" onClick={() => toast.success("Payment successful")}>
        Success
      </Button>
      <Button
        variant="secondary"
        onClick={() => toast.success("Payment successful", { description: DESCRIPTION })}
      >
        Success + Desc
      </Button>
      <Button variant="secondary" onClick={() => toast.info("Payment info")}>
        Info
      </Button>
      <Button
        variant="secondary"
        onClick={() => toast.info("Payment info", { description: DESCRIPTION })}
      >
        Info + Desc
      </Button>
      <Button variant="secondary" onClick={() => toast.warning("Payment warning")}>
        Warning
      </Button>
      <Button
        variant="secondary"
        onClick={() => toast.warning("Payment warning", { description: DESCRIPTION })}
      >
        Warning + Desc
      </Button>
      <Button variant="secondary" onClick={() => toast.error("Payment failed")}>
        Error
      </Button>
      <Button
        variant="secondary"
        onClick={() => toast.error("Payment failed", { description: DESCRIPTION })}
      >
        Error + Desc
      </Button>
      <Button
        variant="secondary"
        onClick={() => toast.loading("Payment loading", { description: DESCRIPTION })}
      >
        Loading
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast("Payment successful", {
            action: { label: "Button", onClick: () => {} },
            cancel: { label: "Button", onClick: () => {} },
          })
        }
      >
        Title + Actions
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast("Payment successful", {
            description: DESCRIPTION,
            action: { label: "Button", onClick: () => {} },
            cancel: { label: "Button", onClick: () => {} },
          })
        }
      >
        Title + Desc + Actions
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast.success("Payment successful", {
            action: { label: "Button", onClick: () => {} },
            cancel: { label: "Button", onClick: () => {} },
          })
        }
      >
        Success + Actions
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast.success("Payment successful", {
            description: DESCRIPTION,
            action: { label: "Button", onClick: () => {} },
            cancel: { label: "Button", onClick: () => {} },
          })
        }
      >
        Success + Desc + Actions
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast.warning("Payment warning", {
            description: DESCRIPTION,
            action: { label: "Button", onClick: () => {} },
            cancel: { label: "Button", onClick: () => {} },
          })
        }
      >
        Warning + Desc + Actions
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast.error("Payment failed", {
            description: DESCRIPTION,
            action: { label: "Button", onClick: () => {} },
            cancel: { label: "Button", onClick: () => {} },
          })
        }
      >
        Error + Desc + Actions
      </Button>
    </div>
  ),
};

// ==================== 兼容层 Demo ====================

/** toastCompat.show() 兼容旧版 toast.show() */
export const CompatToastShow: Story = {
  render: () => (
    <div className="flex flex-col items-start gap-2">
      <Toaster />
      <p className="text-muted-foreground mb-2 text-sm">
        toastCompat.show() — 兼容旧版 toast.show() API
      </p>

      {/* 字符串形式 */}
      <Button variant="secondary" onClick={() => toastCompat.show("操作成功", { type: "success" })}>
        show("msg", type: success)
      </Button>
      <Button variant="secondary" onClick={() => toastCompat.show("请求超时", { type: "error" })}>
        show("msg", type: error)
      </Button>
      <Button variant="secondary" onClick={() => toastCompat.show("请注意", { type: "warning" })}>
        show("msg", type: warning)
      </Button>

      {/* 对象形式 */}
      <Button
        variant="secondary"
        onClick={() =>
          toastCompat.show({ type: "success", title: "订单提交", txt: "限价单已提交" })
        }
      >
        show({"{"} type: success, title, txt {"}"})
      </Button>
      <Button
        variant="secondary"
        onClick={() => toastCompat.show({ type: "error", title: "提交失败", txt: "余额不足" })}
      >
        show({"{"} type: error, title, txt {"}"})
      </Button>

      {/* 只有 txt，没有 title */}
      <Button
        variant="secondary"
        onClick={() => toastCompat.show({ type: "success", txt: "仅 txt 无 title" })}
      >
        show({"{"} type: success, txt only {"}"})
      </Button>
    </div>
  ),
};

/** useToast() hook 兼容旧版 */
export const CompatUseToast: Story = {
  render: () => <CompatUseToastDemo />,
};

function CompatUseToastDemo() {
  const { toast: Toast, dismiss } = useToast();

  return (
    <div className="flex flex-col items-start gap-2">
      <Toaster />
      <p className="text-muted-foreground mb-2 text-sm">useToast() — 兼容旧版 useToast hook</p>

      <Button
        variant="secondary"
        onClick={() => Toast({ title: "操作成功", description: "资金已到账" })}
      >
        toast(title, desc)
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          Toast({ title: "操作失败", description: "网络异常", variant: "destructive" })
        }
      >
        toast(destructive)
      </Button>
      <Button variant="secondary" onClick={() => Toast({ title: "简单提示", variant: "simple" })}>
        toast(simple)
      </Button>
      <Button variant="secondary" onClick={() => Toast.show("兼容 show 方法", { type: "success" })}>
        toast.show("msg")
      </Button>
      <Button
        variant="secondary"
        onClick={() => {
          const id = Toast({ title: "可关闭", description: "点击按钮关闭" });
          setTimeout(() => dismiss(id), 2000);
        }}
      >
        toast → dismiss(2s)
      </Button>
    </div>
  );
}
