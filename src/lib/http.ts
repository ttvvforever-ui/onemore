import "server-only";
import { LibraryError } from "./library";

const PRIVATE = { "cache-control": "private, no-store" };
const MAX_BODY = 150_000;

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: PRIVATE });
}

export function empty(): Response {
  return new Response(null, { status: 204, headers: PRIVATE });
}

export async function readJson(request: Request): Promise<unknown> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isFinite(length) || length < 0 || length > MAX_BODY) {
      throw new LibraryError(length > MAX_BODY ? 413 : 400, length > MAX_BODY ? "内容过长" : "无法读取提交的内容");
    }
  }
  const text = await request.text();
  if (text.length > MAX_BODY) throw new LibraryError(413, "内容过长");
  if (text.trim() === "") throw new LibraryError(400, "无法读取提交的内容");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new LibraryError(400, "无法读取提交的内容");
  }
}

function pgCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  const code = (error as { code: unknown }).code;
  return typeof code === "string" ? code : null;
}

export function libraryFailure(error: unknown): Response {
  if (error instanceof LibraryError) return json({ error: error.message }, error.status);
  const code = pgCode(error);
  if (code === "23505") return json({ error: "已有同名科目" }, 409);
  if (code === "23514") return json({ error: "内容不符合要求" }, 400);
  if ((process.env.CURSOR_APP_ID?.trim() ?? "") === "") console.error(error);
  return json({ error: "操作没有完成，请稍后再试。" }, 500);
}
