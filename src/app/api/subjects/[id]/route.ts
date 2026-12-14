import { authorize } from "@/lib/guard";
import { empty, json, libraryFailure, readJson } from "@/lib/http";
import { deleteSubject, renameSubject } from "@/lib/library";
import { parseSubjectName } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const viewer = await authorize(request, true);
    if (viewer instanceof Response) return viewer;
    const body = await readJson(request);
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return json({ error: "无法读取提交的内容" }, 400);
    }
    const name = parseSubjectName((body as { name?: unknown }).name);
    if (!name.ok) return json({ error: name.error }, 400);
    const { id } = await context.params;
    const subject = await renameSubject(viewer, id, name.value);
    return json({ subject });
  } catch (error) {
    return libraryFailure(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    const viewer = await authorize(request, true);
    if (viewer instanceof Response) return viewer;
    const { id } = await context.params;
    await deleteSubject(viewer, id);
    return empty();
  } catch (error) {
    return libraryFailure(error);
  }
}
