import { authorize } from "@/lib/guard";
import { json, libraryFailure, readJson } from "@/lib/http";
import { createSubject } from "@/lib/library";
import { parseSubjectName } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const viewer = await authorize(request, true);
    if (viewer instanceof Response) return viewer;
    const body = await readJson(request);
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return json({ error: "无法读取提交的内容" }, 400);
    }
    const name = parseSubjectName((body as { name?: unknown }).name);
    if (!name.ok) return json({ error: name.error }, 400);
    const subject = await createSubject(viewer, name.value);
    return json({ subject }, 201);
  } catch (error) {
    return libraryFailure(error);
  }
}
