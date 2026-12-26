import type { RequestHandler } from "express";
import { describe, expect, it } from "vitest";
import {
  verifyBuyer,
  verifyToken,
} from "../../middleware/auth.js";
import { cancelMyOrder } from "./order.controller.js";
import orderRouter from "./order.routes.js";

type RouteLayer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: RequestHandler }>;
  };
};

const routes = (orderRouter as unknown as { stack: RouteLayer[] }).stack
  .flatMap((layer) => (layer.route ? [layer.route] : []));

describe("order routes", () => {
  it("protects buyer order cancellation with authentication and buyer authorization", () => {
    const route = routes.find(
      (candidate) =>
        candidate.path === "/:id/cancel" &&
        candidate.methods.patch === true,
    );

    expect(route?.stack.map(({ handle }) => handle)).toEqual([
      verifyToken,
      verifyBuyer,
      cancelMyOrder,
    ]);
  });
});
