import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Each test file starts its own in-memory MongoDB replica set.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: "test",
      JWT_SECRET: "test-only-jwt-secret-that-is-at-least-32-characters-long",
      CLIENT_URL: "http://localhost:3000",
      CLIENT_ORIGINS: "http://localhost:3000",
      IMGBB_API_KEY: "test-imgbb-key",
      // Use a pinned mongod version. If it is already in the local cache,
      // mongodb-memory-server starts instantly without downloading it.
      MONGOMS_VERSION: "8.2.6",
    },
  },
});
