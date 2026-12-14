import { authorize } from "@/lib/guard";
import { empty, json, libraryFailure, readJson } from "@/lib/http";
import { deleteItem, updateItem } from "@/lib/library";
import { parseItem } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const viewer = await authorize(request, true);
    if (viewer instanceof Response) return viewer;
    const parsed = parseItem(await readJson(request));
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    const { id } = await context.params;
    const item = await updateItem(viewer, id, parsed.value);
    return json({ item });
  } catch (error) {
    return libraryFailure(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    const viewer = await authorize(request, true);
    if (viewer instanceof Response) return viewer;
    const { id } = await context.params;
    await deleteItem(viewer, id);
    return empty();
  } catch (error) {
    return libraryFailure(error);
  }
}
