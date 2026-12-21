import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../src/lib/api-response.js";
import {
  isImageUploadConfigured,
  uploadImageToImgBB,
} from "../src/services/image-upload.service.js";

describe("image upload service (ImgBB)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports configured when IMGBB_API_KEY is present (test env)", () => {
    expect(isImageUploadConfigured()).toBe(true);
  });

  it("sends the image and key as multipart form data and returns the URL", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          url: "https://i.ibb.co/xyz/photo.png",
          delete_url: "https://ibb.co/delete/xyz",
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await uploadImageToImgBB({
      buffer: Buffer.from("image-bytes"),
      mimetype: "image/jpeg",
    });

    expect(result).toEqual({
      url: "https://i.ibb.co/xyz/photo.png",
      deleteUrl: "https://ibb.co/delete/xyz",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.imgbb.com/1/upload");
    expect(options.method).toBe("POST");
    const body = options.body as FormData;
    expect(body.get("key")).toBe("test-imgbb-key");
    expect(body.get("image")).toBeInstanceOf(Blob);
  });

  it("throws a 502 AppError when ImgBB rejects the upload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ success: false, error: { message: "Invalid API key" } }),
      })
    );

    await expect(
      uploadImageToImgBB({ buffer: Buffer.from("x"), mimetype: "image/png" })
    ).rejects.toMatchObject({
      statusCode: 502,
      code: "UPLOAD_FAILED",
    });
  });

  it("throws a 502 AppError when ImgBB is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));

    const error = await uploadImageToImgBB({
      buffer: Buffer.from("x"),
      mimetype: "image/png",
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("UPLOAD_FAILED");
  });
});
