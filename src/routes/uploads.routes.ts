import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { AppError, sendSuccess } from "../lib/api-response.js";
import { requireAuth } from "../middleware/auth.js";
import {
  isImageUploadConfigured,
  uploadImageToImgBB,
} from "../services/image-upload.service.js";

export const uploadsRouter = Router();

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE_BYTES, files: 1 },
  fileFilter(_req, file, callback) {
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
      callback(
        new AppError(
          400,
          "Only JPG, PNG, WEBP or GIF images are allowed",
          "INVALID_FILE_TYPE"
        )
      );
      return;
    }
    callback(null, true);
  },
});

function requireUploadConfigured(
  _req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (!isImageUploadConfigured()) {
    next(
      new AppError(
        503,
        "Image uploads are not configured on the server",
        "UPLOAD_NOT_CONFIGURED"
      )
    );
    return;
  }
  next();
}

// POST /api/uploads/image — authenticated users upload a profile image.
// The file is forwarded to ImgBB from the server; only the resulting URL is returned.
uploadsRouter.post(
  "/image",
  requireAuth,
  requireUploadConfigured,
  upload.single("image"),
  async (req, res) => {
    if (!req.file) {
      throw new AppError(400, "Please choose an image to upload", "NO_FILE");
    }

    const uploaded = await uploadImageToImgBB({
      buffer: req.file.buffer,
      mimetype: req.file.mimetype,
    });

    return sendSuccess(res, {
      status: 201,
      message: "Image uploaded successfully",
      data: { url: uploaded.url },
    });
  }
);
