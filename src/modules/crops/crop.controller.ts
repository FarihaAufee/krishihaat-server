import { type Request, type RequestHandler, type Response } from "express";
import { CropError } from "./crop.errors.js";
import * as cropService from "./crop.service.js";
import {
  parseCreateCropInput,
  parseUpdateCropInput,
} from "./crop.validation.js";

const sendSuccess = (
  res: Response,
  status: number,
  message: string,
  data?: unknown,
): void => {
  res.status(status).json({
    success: true,
    message,
    ...(data === undefined ? {} : { data }),
  });
};

const handle = (
  action: (req: Request, res: Response) => Promise<void>,
): RequestHandler => {
  return async (req: Request, res: Response) => {
    try {
      await action(req, res);
    } catch (error) {
      if (error instanceof CropError) {
        res.status(error.status).json({
          success: false,
          message: error.message,
        });
        return;
      }

      console.error(error);
      res.status(500).json({
        success: false,
        message: "Unable to process crop request",
      });
    }
  };
};

export const listCrops = handle(async (_req, res) => {
  const crops = await cropService.listCrops();
  sendSuccess(res, 200, "Active crops retrieved", crops);
});

export const listAllCrops = handle(async (_req, res) => {
  const crops = await cropService.listCrops({ includeInactive: true });
  sendSuccess(res, 200, "Crops retrieved", crops);
});

export const getCropById = handle(async (req, res) => {
  const crop = await cropService.getCropById(req.params.id);
  sendSuccess(res, 200, "Crop retrieved", crop);
});

export const getAdminCropById = handle(async (req, res) => {
  const crop = await cropService.getCropById(req.params.id, {
    includeInactive: true,
  });
  sendSuccess(res, 200, "Crop retrieved", crop);
});

export const createCrop = handle(async (req, res) => {
  const input = parseCreateCropInput(req.body);
  const crop = await cropService.createCrop(input);
  sendSuccess(res, 201, "Crop created", crop);
});

export const updateCrop = handle(async (req, res) => {
  const input = parseUpdateCropInput(req.body);
  const crop = await cropService.updateCrop(req.params.id, input);
  sendSuccess(res, 200, "Crop updated", crop);
});

export const deactivateCrop = handle(async (req, res) => {
  const crop = await cropService.deactivateCrop(req.params.id);
  sendSuccess(res, 200, "Crop deactivated", crop);
});

export const deleteCrop = handle(async (req, res) => {
  const result = await cropService.deleteCrop(req.params.id);
  sendSuccess(res, 200, "Crop deleted", result);
});
