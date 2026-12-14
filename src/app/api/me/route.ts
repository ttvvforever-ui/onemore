import { authorize } from "@/lib/guard";
import { json, libraryFailure } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const viewer = await authorize(request, false);
    if (viewer instanceof Response) return viewer;
    return json({ name: viewer.name, kind: viewer.kind });
  } catch (error) {
    return libraryFailure(error);
  }
}
