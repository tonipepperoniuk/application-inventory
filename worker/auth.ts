import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Context, Next } from "hono";

const jwksByIssuer = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function normalizeTeamIssuer(rawTeamDomain: string): string {
  const trimmed = rawTeamDomain.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return "";
  }
  if (trimmed.startsWith("https://")) {
    return trimmed;
  }
  if (trimmed.includes(".cloudflareaccess.com")) {
    return `https://${trimmed}`;
  }
  return `https://${trimmed}.cloudflareaccess.com`;
}

function extractAccessToken(request: Request): string | null {
  const headerJwt = request.headers.get("Cf-Access-Jwt-Assertion");
  if (headerJwt && headerJwt.trim()) {
    return headerJwt.trim();
  }

  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader) {
    return null;
  }

  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    if (rawName === "CF_Authorization" && rest.length > 0) {
      return rest.join("=").trim();
    }
  }
  return null;
}

function getJwksForIssuer(issuer: string) {
  let cached = jwksByIssuer.get(issuer);
  if (!cached) {
    cached = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    jwksByIssuer.set(issuer, cached);
  }
  return cached;
}

export interface AuthenticatedPrincipal {
  email: string;
  mode: "development-bypass" | "cloudflare-access";
}

export async function verifyCloudflareAccessMiddleware(
  c: Context<{ Bindings: Env; Variables: { principal: AuthenticatedPrincipal } }>,
  next: Next
): Promise<Response | void> {
  if (c.env.ENVIRONMENT === "development") {
    c.set("principal", {
      email: "local-dev@efflorescelabs.com",
      mode: "development-bypass",
    });
    await next();
    return;
  }

  const issuer = normalizeTeamIssuer(c.env.CF_ACCESS_TEAM_DOMAIN || "");
  const audience = (c.env.CF_ACCESS_AUD || "").trim();

  if (!issuer || !audience) {
    console.error(
      JSON.stringify({
        message: "Cloudflare Access configuration missing in production",
        hasIssuer: Boolean(issuer),
        hasAudience: Boolean(audience),
        path: new URL(c.req.url).pathname,
      })
    );
    return c.json(
      {
        error: "Zero-Trust Access misconfigured",
        detail:
          "CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD must be configured in production.",
      },
      503
    );
  }

  const token = extractAccessToken(c.req.raw);
  if (!token) {
    return c.json(
      {
        error: "Unauthorized",
        detail: "Missing Cf-Access-Jwt-Assertion header from Cloudflare Access.",
      },
      401
    );
  }

  try {
    const jwks = getJwksForIssuer(issuer);
    const { payload } = await jwtVerify(token, jwks, {
      issuer,
      audience,
    });

    const email =
      typeof payload.email === "string" && payload.email
        ? payload.email
        : "verified@efflorescelabs.com";

    c.set("principal", {
      email,
      mode: "cloudflare-access",
    });

    await next();
  } catch (err) {
    console.error(
      JSON.stringify({
        message: "Cloudflare Access JWT verification failed",
        error: err instanceof Error ? err.message : String(err),
        path: new URL(c.req.url).pathname,
      })
    );
    return c.json(
      {
        error: "Forbidden",
        detail: "Invalid or expired Cloudflare Access assertion.",
      },
      403
    );
  }
}
