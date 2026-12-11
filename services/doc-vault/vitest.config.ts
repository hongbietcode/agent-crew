import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [
          cloudflareTest(async () => ({
            main: "./src/worker/index.ts",
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: {
              bindings: {
                APP_ORIGIN: "https://app.test",
                CONTENT_ORIGIN: "https://content.test",
                UPLOAD_ALLOWLIST: "owner@example.com,@uploaders.test",
                MAX_UPLOAD_BYTES: "10485760",
                USER_QUOTA_BYTES: "8388608",
                TOTAL_QUOTA_BYTES: "67108864",
                GOOGLE_CLIENT_ID: "client-id",
                GOOGLE_CLIENT_SECRET: "client-secret",
                CONTENT_SIGNING_KEY: "test-signing-key",
                TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, "migrations")),
              },
            },
          })),
        ],
        test: {
          name: "worker",
          include: ["test/**/*.test.ts"],
          setupFiles: ["./test/apply-migrations.ts"],
        },
      },
      {
        plugins: [react()],
        test: { name: "web", include: ["test-web/**/*.test.tsx"], environment: "jsdom" },
      },
    ],
  },
});
