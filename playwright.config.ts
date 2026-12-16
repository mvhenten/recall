import { defineConfig, devices } from "@playwright/test";

const PORT = process.env.E2E_PORT ?? "8799";

// The dashboard against the real Worker on wrangler dev, with no mocks, on a desktop and a phone.
export default defineConfig({
  testDir: "test/e2e",
  testMatch: "*.spec.ts",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: `http://127.0.0.1:${PORT}`, screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "node test/e2e/serve.mjs",
    url: `http://127.0.0.1:${PORT}/openapi.json`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
  },
});
