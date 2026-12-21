import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import multer from "multer";
import { ZodError } from "zod";
import { AppError } from "../lib/api-response.js";
import { env } from "../config/env.js";

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    code: "NOT_FOUND",
  });
}

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (res.headersSent) return;

  if (error instanceof AppError) {
    res.status(error.statusCode).json({
      success: false,
      message: error.message,
      code: error.code,
      ...(error.errors ? { errors: error.errors } : {}),
    });
    return;
  }

  if (error instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: "Validation failed",
      code: "VALIDATION_ERROR",
      errors: error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  if (error instanceof mongoose.Error.ValidationError) {
    res.status(400).json({
      success: false,
      message: "Validation failed",
      code: "VALIDATION_ERROR",
      errors: Object.values(error.errors).map((issue) => ({
        field: issue.path,
        message: issue.message,
      })),
    });
    return;
  }

  if (error instanceof mongoose.Error.CastError) {
    res.status(400).json({
      success: false,
      message: "Invalid identifier",
      code: "VALIDATION_ERROR",
    });
    return;
  }

  const maybeMongoError = error as { code?: number; keyValue?: Record<string, unknown> };
  if (maybeMongoError?.code === 11000) {
    const fields = Object.keys(maybeMongoError.keyValue ?? {});
    res.status(409).json({
      success: false,
      message: "A record with the same value already exists",
      code: "CONFLICT",
      ...(fields.length > 0
        ? {
            errors: fields.map((field) => ({
              field,
              message: "Already in use",
            })),
          }
        : {}),
    });
    return;
  }

  if (error instanceof multer.MulterError) {
    const message =
      error.code === "LIMIT_FILE_SIZE"
        ? "Image must be 5 MB or smaller"
        : "Invalid image upload";
    res.status(400).json({
      success: false,
      message,
      code: "UPLOAD_ERROR",
    });
    return;
  }

  // CORS rejection thrown by the origin callback
  if (error instanceof Error && error.message === "Origin not allowed") {
    res.status(403).json({
      success: false,
      message: "Origin not allowed",
      code: "FORBIDDEN",
    });
    return;
  }

  console.error("Unhandled error:", error);
  res.status(500).json({
    success: false,
    message: "Something went wrong. Please try again later.",
    code: "INTERNAL_ERROR",
    ...(env.NODE_ENV !== "production" && error instanceof Error
      ? { debug: error.message }
      : {}),
  });
}
