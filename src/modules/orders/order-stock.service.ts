import { Batch, type BatchDocument } from "../batches/batch.model.js";
import type { OrderDocument } from "./order.model.js";

type StockOrder = Pick<OrderDocument, "_id" | "batchId" | "quantityKg">;

const isApplied = (
  batch: Pick<
    BatchDocument,
    "_id" | "appliedOrderIds" | "restoredOrderIds"
  > | null,
  orderId: OrderDocument["_id"],
): boolean =>
  Boolean(
    batch?.appliedOrderIds?.some(
      (appliedId) => String(appliedId) === orderId.toString(),
    ) &&
      !batch.restoredOrderIds?.some(
        (restoredId) => String(restoredId) === orderId.toString(),
      ),
  );

export const restoreOrderStockOnce = async (
  order: StockOrder,
): Promise<void> => {
  const restoreFilter = {
    _id: order.batchId,
    appliedOrderIds: order._id,
    restoredOrderIds: { $ne: order._id },
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const restored = await Batch.findOneAndUpdate(
      restoreFilter,
      {
        $inc: { availableKg: order.quantityKg },
        $pull: { appliedOrderIds: order._id },
        $addToSet: { restoredOrderIds: order._id },
      },
      { new: true },
    ).lean<BatchDocument | null>();

    if (restored) {
      return;
    }

    const markedWithoutRestoration = await Batch.findOneAndUpdate(
      {
        _id: order.batchId,
        appliedOrderIds: { $ne: order._id },
        restoredOrderIds: { $ne: order._id },
      },
      { $addToSet: { restoredOrderIds: order._id } },
      { new: true },
    ).lean<BatchDocument | null>();

    if (markedWithoutRestoration) {
      return;
    }

    const batch = await Batch.findById(order.batchId, {
      appliedOrderIds: 1,
      restoredOrderIds: 1,
    }).lean<
      Pick<BatchDocument, "_id" | "appliedOrderIds" | "restoredOrderIds"> | null
    >();

    if (!isApplied(batch, order._id)) {
      return;
    }
  }

  throw new Error("Unable to restore cancelled order stock");
};
