import type { Response } from "express";

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface FieldError {
  field: string;
  message: string;
}

/** Builds the standard pagination object returned in `meta`. */
export function buildPaginationMeta(
  page: number,
  limit: number,
  total: number
): PaginationMeta {
  const totalPages = Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}

export function sendSuccess<T>(
  res: Response,
  options: {
    status?: number;
    message?: string;
    data?: T;
    meta?: PaginationMeta;
  } = {}
): Response {
  const { status = 200, message = "OK", data = null, meta } = options;
  return res.status(status).json({
    success: true,
    message,
    data,
    ...(meta ? { meta } : {}),
  });
}

export class AppError extends Error {
  statusCode: number;
  code: string;
  errors?: FieldError[];

  constructor(
    statusCode: number,
    message: string,
    code = "APP_ERROR",
    errors?: FieldError[]
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.errors = errors;
  }
}
