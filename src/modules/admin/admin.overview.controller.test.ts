import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getOverview } from "./admin.controller.js";

const { overviewService } = vi.hoisted(() => ({
  overviewService: { getOverview: vi.fn() },
}));

vi.mock("./admin.overview.service.js", () => overviewService);

const createMockRes = () => {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
  };
  res.status.mockReturnValue(res);
  return res as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
};

describe("admin overview controller", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the standard success envelope with overview data", async () => {
    const data = {
      users: { total: 3, verifiedOperators: 1 },
    };
    overviewService.getOverview.mockResolvedValue(data);
    const res = createMockRes();

    await getOverview({} as Request, res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: "Overview retrieved",
      data,
    });
  });

  it("returns the standard error envelope when aggregation fails", async () => {
    overviewService.getOverview.mockRejectedValue(new Error("MongoDB unavailable"));
    const res = createMockRes();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await getOverview({} as Request, res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: "Unable to process admin request",
    });
    errorSpy.mockRestore();
  });
});
