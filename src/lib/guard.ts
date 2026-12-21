import "server-only";
import { getIdentity } from "../../cursor/identity.js";

export type Viewer = {
  sub: string;
  name: string;
  kind: "person" | "key";
  stage: "production" | "preview";
};

const PRIVATE = { "cache-control": "private, no-store" };
const SHARED_OWNER = "shared";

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

export async function authorize(request: Request, mutation: boolean): Promise<Viewer | Response> {
  if (mutation && crossSiteBlocked(request)) {
    return Response.json({ error: "无法从其他网站提交" }, { status: 403, headers: PRIVATE });
  }
  // A public app has no signed-in viewer. The identity header, when the host still
  // sends one, is used only to keep preview traffic off the production rows.
  const identity = await getIdentity(request);
  const stage =
    identity.verified && (identity.stage === "preview" || identity.stage === "production")
      ? identity.stage
      : "production";
  return { sub: SHARED_OWNER, name: "", kind: "person", stage };
}
