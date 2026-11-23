import type { Meta, StoryObj } from "@storybook/react-vite";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  confirm,
} from "../src/ui/alert-dialog";
import { Button } from "../src/ui/button";

const meta: Meta<typeof AlertDialogContent> = {
  title: "BASE COMPONENTS/AlertDialog",
  component: AlertDialogContent,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof AlertDialogContent>;

export const Default: Story = {
  render: () => (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline">Delete Account</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Are you sure?</AlertDialogTitle>
          <AlertDialogDescription>
            This action cannot be undone. This will permanently delete your account and remove your
            data from our servers.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction>Continue</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ),
};

// export const Small: Story = {
//   render: () => (
//     <AlertDialog>
//       <AlertDialogTrigger asChild>
//         <Button variant="outline">Confirm</Button>
//       </AlertDialogTrigger>
//       <AlertDialogContent size="sm">
//         <AlertDialogHeader>
//           <AlertDialogTitle>Confirm action</AlertDialogTitle>
//           <AlertDialogDescription>Are you sure you want to proceed?</AlertDialogDescription>
//         </AlertDialogHeader>
//         <AlertDialogFooter>
//           <AlertDialogCancel>Cancel</AlertDialogCancel>
//           <AlertDialogAction>OK</AlertDialogAction>
//         </AlertDialogFooter>
//       </AlertDialogContent>
//     </AlertDialog>
//   ),
// };

export const Confirm: Story = {
  render: () => (
    <Button
      onClick={async () => {
        const result = await confirm({
          title: "Delete Item",
          content: "Are you sure you want to delete this item?",
          cancelText: "No",
          confirmText: "Yes(demo)",
          confirmProps: {
            variant: "destructive",
          },
        });
        alert(`User selected: ${result ? "Yes" : "No"}`);
      }}
    >
      confirm
    </Button>
  ),
};

export const ConfirmWithoutCancel: Story = {
  render: () => (
    <Button
      onClick={async () => {
        await confirm({
          title: "Operation complete",
          description: "This command-style dialog hides the cancel button.",
          cancel: false,
          confirmText: "OK",
          contentClassName: "text-center",
        });
      }}
    >
      confirm without cancel
    </Button>
  ),
};

export const RichDescription: Story = {
  render: () => (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline">Open Rich Description</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Advanced settings</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="grid gap-2">
              <div className="text-foreground">Display custom content inside description.</div>
              <div>Useful when a dialog contains structured controls or multiple rows.</div>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction>Confirm</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ),
};

export const Destructive: Story = {
  render: () => (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline">Delete</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete item</AlertDialogTitle>
          <AlertDialogDescription>
            This will permanently delete the selected item. This action cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={"destructive"}>Delete</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ),
};
