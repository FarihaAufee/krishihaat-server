import type { RequestHandler } from "express";
import { describe, expect, it } from "vitest";
import { verifyAdmin, verifyToken } from "../../middleware/auth.js";
import adminRouter from "./admin.routes.js";
import {
  createCategory,
  deactivateCategory,
  getOverview,
  listCategories,
  updateCategory,
} from "./admin.controller.js";

type RouteLayer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: RequestHandler }>;
  };
};

const routes = (adminRouter as unknown as { stack: RouteLayer[] }).stack
  .flatMap((layer) => (layer.route ? [layer.route] : []));
const routerStack = (adminRouter as unknown as { stack: RouteLayer[] }).stack;

describe("admin routes", () => {
  it("protects all admin endpoints with authentication and admin authorization", () => {
    expect(
      routerStack
        .filter((layer) => !layer.route)
        .map((layer) => (layer as unknown as { handle: RequestHandler }).handle),
    ).toEqual([verifyToken, verifyAdmin]);

    const overviewRoute = routes.find(
      (candidate) =>
        candidate.path === "/overview" && candidate.methods.get === true,
    );
    expect(overviewRoute?.stack.map(({ handle }) => handle)).toEqual([
      getOverview,
    ]);

    const categoryRoutes = [
      { method: "get", path: "/categories", handler: listCategories },
      { method: "post", path: "/categories", handler: createCategory },
      { method: "patch", path: "/categories/:key", handler: updateCategory },
      {
        method: "patch",
        path: "/categories/:key/deactivate",
        handler: deactivateCategory,
      },
    ];

    for (const expected of categoryRoutes) {
      const route = routes.find(
        (candidate) =>
          candidate.path === expected.path &&
          candidate.methods[expected.method] === true,
      );
      expect(route?.stack.map(({ handle }) => handle)).toEqual([expected.handler]);
    }
  });
});
