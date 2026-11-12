import { useStore } from "../store";

const captureModules = { newInvoice: "sales", newBill: "purchases", newReceipt: "collections" } as const;

export function capture(trigger: keyof typeof captureModules): void {
  const { setModule, bumpTrigger } = useStore.getState();
  setModule(captureModules[trigger]);
  bumpTrigger(trigger);
}
