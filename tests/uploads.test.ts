import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { registerUser } from "./helpers/auth.js";
import { setupTestDatabase } from "./helpers/test-db.js";

const uploadMocks = vi.hoisted(() => ({
  isImageUploadConfigured: vi.fn(() => true),
  uploadImageToImgBB: vi.fn(),
}));

vi.mock("../src/services/image-upload.service.js", () => uploadMocks);

const { isImageUploadConfigured, uploadImageToImgBB } = uploadMocks;

setupTestDatabase();

const app = createApp();

const fakeImage = Buffer.from("fake-png-bytes");

describe("POST /api/uploads/image", () => {
  beforeEach(() => {
    isImageUploadConfigured.mockReturnValue(true);
    uploadImageToImgBB.mockReset();
  });

  it("requires authentication", async () => {
    const res = await request(app)
      .post("/api/uploads/image")
      .attach("image", fakeImage, { filename: "avatar.png", contentType: "image/png" });

    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHORIZED");
  });

  it("returns 503 when ImgBB is not configured", async () => {
    const { cookie, csrfToken } = await registerUser(app);
    isImageUploadConfigured.mockReturnValue(false);

    const res = await request(app)
      .post("/api/uploads/image")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken)
      .attach("image", fakeImage, { filename: "avatar.png", contentType: "image/png" });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe("UPLOAD_NOT_CONFIGURED");
  });

  it("rejects a request without the CSRF token", async () => {
    const { cookie } = await registerUser(app);

    const res = await request(app)
      .post("/api/uploads/image")
      .set("Cookie", cookie)
      .attach("image", fakeImage, { filename: "avatar.png", contentType: "image/png" });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("CSRF_TOKEN_INVALID");
  });

  it("uploads an image and returns only the hosted URL", async () => {
    const { cookie, csrfToken } = await registerUser(app);
    uploadImageToImgBB.mockResolvedValue({
      url: "https://i.ibb.co/abc123/avatar.png",
      deleteUrl: "https://ibb.co/delete/secret",
    });

    const res = await request(app)
      .post("/api/uploads/image")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken)
      .attach("image", fakeImage, { filename: "avatar.png", contentType: "image/png" });

    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ url: "https://i.ibb.co/abc123/avatar.png" });
    expect(res.body.data).not.toHaveProperty("deleteUrl");
    expect(uploadImageToImgBB).toHaveBeenCalledWith({
      buffer: expect.any(Buffer),
      mimetype: "image/png",
    });
  });

  it("rejects requests with no image file", async () => {
    const { cookie, csrfToken } = await registerUser(app);

    const res = await request(app)
      .post("/api/uploads/image")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("NO_FILE");
  });

  it("rejects non-image files", async () => {
    const { cookie, csrfToken } = await registerUser(app);

    const res = await request(app)
      .post("/api/uploads/image")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken)
      .attach("image", Buffer.from("plain text"), {
        filename: "notes.txt",
        contentType: "text/plain",
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_FILE_TYPE");
    expect(uploadImageToImgBB).not.toHaveBeenCalled();
  });

  it("rejects images larger than 5 MB", async () => {
    const { cookie, csrfToken } = await registerUser(app);
    const largeBuffer = Buffer.alloc(5 * 1024 * 1024 + 10, 1);

    const res = await request(app)
      .post("/api/uploads/image")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken)
      .attach("image", largeBuffer, { filename: "huge.png", contentType: "image/png" });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("UPLOAD_ERROR");
    expect(res.body.message).toMatch(/5 MB/);
  });
});
