import "server-only";
import { requireIdentity } from "../../cursor/identity.js";

export type Viewer = {
  sub: string;
  name: string;
  kind: "person" | "key";
  stage: "production" | "preview";
};

const PRIVATE = { "cache-control": "private, no-store" };

function crossSiteBlocked(request: Request): boolean {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  const site = request.headers.get("sec-fetch-site");
  if (site === "same-origin" || site === "none") return false;
  if (site === null) {
    const origin = request.headers.get("origin");
    return origin === null || origin.trim() === "" || origin === "null";
  }
  return true;
}

function toViewer(identity: {
  verified?: boolean;
  sub?: unknown;
  name?: unknown;
  kind?: unknown;
  stage?: unknown;
}): Viewer | null {
  if (identity.verified !== true) return null;
  if (typeof identity.sub !== "string" || identity.sub.length === 0 || identity.sub.length > 500) return null;
  if (identity.kind !== "person" && identity.kind !== "key") return null;
  if (identity.stage !== "production" && identity.stage !== "preview") return null;
  return {
    sub: identity.sub,
    name: typeof identity.name === "string" ? identity.name : "",
    kind: identity.kind,
    stage: identity.stage,
  };
}

export async function authorize(request: Request, mutation: boolean): Promise<Viewer | Response> {
  if (mutation && crossSiteBlocked(request)) {
    return Response.json({ error: "无法从其他网站提交" }, { status: 403, headers: PRIVATE });
  }
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  const viewer = toViewer(identity);
  if (viewer === null) {
    return Response.json(
      { error: "unauthorized", reason: "invalid_claims" },
      { status: 401, headers: PRIVATE },
    );
  }
  return viewer;
}
