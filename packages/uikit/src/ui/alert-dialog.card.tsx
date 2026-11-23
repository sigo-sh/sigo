import { Stage, type ComponentCard } from "../card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./alert-dialog";

const noFocus = (e: Event) => e.preventDefault();

export const card: ComponentCard = {
  name: "AlertDialog",
  group: "Overlays",
  height: 360,
  render: () => (
    <div className="flex gap-4">
      <Stage width={640} height={320}>
        <AlertDialog defaultOpen>
          <AlertDialogContent draggable={false} onOpenAutoFocus={noFocus}>
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel all orders?</AlertDialogTitle>
              <AlertDialogDescription>
                This cancels every open order on every market. It cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep orders</AlertDialogCancel>
              <AlertDialogAction>Cancel all</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Stage>
      <Stage width={640} height={320}>
        <AlertDialog defaultOpen>
          <AlertDialogContent size="sm" draggable={false} onOpenAutoFocus={noFocus}>
            <AlertDialogHeader>
              <AlertDialogTitle>Log out?</AlertDialogTitle>
              <AlertDialogDescription>You can log back in with your phone.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Stay</AlertDialogCancel>
              <AlertDialogAction>Log out</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Stage>
    </div>
  ),
};
