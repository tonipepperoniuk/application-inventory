import { describe, expect, it } from "vitest";
import workerEntry from "../index";
import { createTestEnv, dummyCtx } from "./testHelpers";

describe("Cloudflare Zero Trust Access Middleware", () => {
  it("fails closed with 503 in production when CF_ACCESS_AUD is missing", async () => {
    const { env } = createTestEnv({
      ENVIRONMENT: "production",
      CF_ACCESS_AUD: "",
    });
    const res = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/health"),
      env,
      dummyCtx
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("misconfigured");
  });

  it("returns 401 in production when Cf-Access-Jwt-Assertion header and cookie are absent", async () => {
    const { env } = createTestEnv({
      ENVIRONMENT: "production",
      CF_ACCESS_TEAM_DOMAIN: "lucky-pond-a026.cloudflareaccess.com",
      CF_ACCESS_AUD: "real-aud-tag",
    });
    const res = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/health"),
      env,
      dummyCtx
    );
    expect(res.status).toBe(401);
  });

  it("returns 403 in production when Cf-Access-Jwt-Assertion is invalid", async () => {
    const { env } = createTestEnv({
      ENVIRONMENT: "production",
      CF_ACCESS_TEAM_DOMAIN: "lucky-pond-a026.cloudflareaccess.com",
      CF_ACCESS_AUD: "real-aud-tag",
    });
    const res = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/health", {
        headers: { "Cf-Access-Jwt-Assertion": "not.a.valid.jwt" },
      }),
      env,
      dummyCtx
    );
    expect(res.status).toBe(403);
  });

  it("bypasses JWT verification only when ENVIRONMENT === 'development'", async () => {
    const { env } = createTestEnv({ ENVIRONMENT: "development" });
    const res = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/health"),
      env,
      dummyCtx
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      authMode: string;
      principalEmail: string;
    };
    expect(body.authMode).toBe("development-bypass");
    expect(body.principalEmail).toBe("local-dev@efflorescelabs.com");
  });
});
