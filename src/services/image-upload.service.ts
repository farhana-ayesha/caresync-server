import { AppError } from "../lib/api-response.js";
import { env } from "../config/env.js";

export interface UploadedImage {
  url: string;
  deleteUrl: string | null;
}

interface ImgBBResponse {
  success?: boolean;
  data?: {
    url?: string;
    delete_url?: string;
  };
  error?: {
    message?: string;
  };
}

export function isImageUploadConfigured(): boolean {
  return env.IMGBB_API_KEY.trim().length > 0;
}

/**
 * Uploads an image buffer to ImgBB using the server-side API key.
 * The key never leaves the backend.
 */
export async function uploadImageToImgBB(file: {
  buffer: Buffer;
  mimetype: string;
}): Promise<UploadedImage> {
  const formData = new FormData();
  formData.append("key", env.IMGBB_API_KEY);
  formData.append(
    "image",
    new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }),
    "caresync-image"
  );

  let response: Response;
  try {
    response = await fetch("https://api.imgbb.com/1/upload", {
      method: "POST",
      body: formData,
    });
  } catch {
    throw new AppError(
      502,
      "Could not reach the image hosting service. Please try again.",
      "UPLOAD_FAILED"
    );
  }

  const result = (await response.json().catch(() => null)) as ImgBBResponse | null;
  const url = result?.data?.url;

  if (!response.ok || !result?.success || !url) {
    throw new AppError(
      502,
      result?.error?.message || "Image upload failed. Please try another image.",
      "UPLOAD_FAILED"
    );
  }

  return { url, deleteUrl: result.data?.delete_url ?? null };
}
