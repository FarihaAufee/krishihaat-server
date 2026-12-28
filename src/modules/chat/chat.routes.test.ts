import { describe, expect, it } from "vitest";
import chatRouter from "./chat.routes.js";

type RouteLayer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: Function; name?: string }>;
  };
};

describe("chat routes", () => {
  it("exposes POST / with rate limit and handler", () => {
    const layers = (chatRouter as unknown as { stack: RouteLayer[] }).stack;
    const route = layers.find((l) => l.route?.path === "/" && l.route.methods.post);
    expect(route).toBeDefined();
    expect(route?.route?.stack.length).toBe(2);
  });
});
