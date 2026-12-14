import { authorize } from "@/lib/guard";
import { json, libraryFailure, readJson } from "@/lib/http";
import { createItem } from "@/lib/library";
import { parseItem } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const viewer = await authorize(request, true);
    if (viewer instanceof Response) return viewer;
    const parsed = parseItem(await readJson(request));
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    const item = await createItem(viewer, parsed.value);
    return json({ item }, 201);
  } catch (error) {
    return libraryFailure(error);
  }
}
