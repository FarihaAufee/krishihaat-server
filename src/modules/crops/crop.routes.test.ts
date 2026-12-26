import type { RequestHandler } from "express";
import { describe, expect, it } from "vitest";
import { verifyAdmin, verifyToken } from "../../middleware/auth.js";
import { getAdminCropById, getCropById } from "./crop.controller.js";
import cropRouter from "./crop.routes.js";

type RouteLayer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: RequestHandler }>;
  };
};

const routes = (cropRouter as unknown as { stack: RouteLayer[] }).stack
  .flatMap((layer) => (layer.route ? [layer.route] : []));

describe("crop routes", () => {
  it("protects the admin crop-by-id endpoint with authentication and admin authorization", () => {
    const route = routes.find(
      (candidate) =>
        candidate.path === "/admin/:id" && candidate.methods.get === true,
    );

    expect(route?.stack.map(({ handle }) => handle)).toEqual([
      verifyToken,
      verifyAdmin,
      getAdminCropById,
    ]);
  });

  it("keeps the public crop-by-id endpoint separate and unchanged", () => {
    const route = routes.find(
      (candidate) => candidate.path === "/:id" && candidate.methods.get === true,
    );

    expect(route?.stack.map(({ handle }) => handle)).toEqual([getCropById]);
  });
});
