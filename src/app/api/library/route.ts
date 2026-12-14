import { authorize } from "@/lib/guard";
import { json, libraryFailure } from "@/lib/http";
import { listLibrary } from "@/lib/library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const viewer = await authorize(request, false);
    if (viewer instanceof Response) return viewer;
    const url = new URL(request.url);
    const snapshot = await listLibrary(viewer, {
      subjectId: url.searchParams.get("subjectId"),
      q: url.searchParams.get("q"),
    });
    return json(snapshot);
  } catch (error) {
    return libraryFailure(error);
  }
}
