import "server-only";
import { sql } from "./db";
import type { Viewer } from "./guard";
import type { ItemInput, LibraryItem, LibrarySnapshot, Subject } from "./types";
import { likePattern, parseOptionalSubjectId, parseQuery, parseSubjectId } from "./validate";

const SUBJECT_LIMIT = 200;
const ITEM_LIMIT = 2_000;
const PAGE_LIMIT = 300;

export class LibraryError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "LibraryError";
    this.status = status;
  }
}

type Row = Record<string, unknown>;

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return new Date(0).toISOString();
}

function mapTags(value: unknown): string[] {
  const source = typeof value === "string" ? parseJson(value) : value;
  if (!Array.isArray(source)) return [];
  return source.filter((tag): tag is string => typeof tag === "string");
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function mapSubject(row: Row): Subject {
  return {
    id: String(row.id),
    name: String(row.name),
    itemCount: Number(row.item_count ?? 0),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function mapItem(row: Row): LibraryItem {
  return {
    id: String(row.id),
    subjectId: String(row.subject_id),
    subjectName: String(row.subject_name ?? ""),
    title: String(row.title),
    kind: row.kind === "link" ? "link" : "note",
    body: String(row.body ?? ""),
    tags: mapTags(row.tags),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

async function adoptSharedLibrary(stage: Viewer["stage"]): Promise<void> {
  const shared = await sql<Row>(
    `select 1 as present from subjects where owner = 'shared' and stage = $1
     union all
     select 1 as present from items where owner = 'shared' and stage = $1
     limit 1`,
    [stage],
  );
  if (shared.length > 0) return;
  const owners = await sql<{ owner: string }>(
    `select owner from subjects where stage = $1 and owner <> 'shared'
     union
     select owner from items where stage = $1 and owner <> 'shared'`,
    [stage],
  );
  if (owners.length !== 1) return;
  const previous = owners[0].owner;
  await sql("update items set owner = 'shared' where owner = $1 and stage = $2", [previous, stage]);
  await sql("update subjects set owner = 'shared' where owner = $1 and stage = $2", [previous, stage]);
}

export async function listLibrary(
  viewer: Viewer,
  filters: { subjectId: string | null; q: string | null },
): Promise<LibrarySnapshot> {
  await adoptSharedLibrary(viewer.stage);
  const subjectFilter = parseOptionalSubjectId(filters.subjectId);
  if (!subjectFilter.ok) throw new LibraryError(400, subjectFilter.error);
  const query = parseQuery(filters.q);
  if (!query.ok) throw new LibraryError(400, query.error);

  const subjects = (
    await sql<Row>(
      `select id, name, created_at, updated_at,
        (select count(*)::int from items
          where items.subject_id = subjects.id
            and items.owner = subjects.owner
            and items.stage = subjects.stage) as item_count
      from subjects
      where owner = $1 and stage = $2
      order by name asc, id asc`,
      [viewer.sub, viewer.stage],
    )
  ).map(mapSubject);

  const pattern = query.value === null ? null : likePattern(query.value);
  const rows = await sql<Row>(
    `select items.id, items.subject_id, items.title, items.kind, items.body, items.tags,
        items.created_at, items.updated_at, subjects.name as subject_name
      from items
      join subjects
        on subjects.id = items.subject_id
        and subjects.owner = items.owner
        and subjects.stage = items.stage
      where items.owner = $1
        and items.stage = $2
        and (cast($3 as text) is null or items.subject_id = cast($3 as text))
        and (
          cast($4 as text) is null
          or items.title ilike cast($4 as text) escape '!'
          or items.body ilike cast($4 as text) escape '!'
          or exists (
            select 1 from jsonb_array_elements_text(items.tags) as tag
            where tag ilike cast($4 as text) escape '!'
          )
        )
      order by items.updated_at desc, items.id desc
      limit $5`,
    [viewer.sub, viewer.stage, subjectFilter.value, pattern, PAGE_LIMIT + 1],
  );

  return {
    subjects,
    items: rows.slice(0, PAGE_LIMIT).map(mapItem),
    truncated: rows.length > PAGE_LIMIT,
  };
}

async function countRows(sqlText: string, viewer: Viewer): Promise<number> {
  const rows = await sql<Row>(sqlText, [viewer.sub, viewer.stage]);
  return Number(rows[0]?.count ?? 0);
}

export async function createSubject(viewer: Viewer, name: string): Promise<Subject> {
  await adoptSharedLibrary(viewer.stage);
  if ((await countRows("select count(*)::int as count from subjects where owner = $1 and stage = $2", viewer)) >= SUBJECT_LIMIT) {
    throw new LibraryError(400, "科目太多了，先整理一下再添加。");
  }
  const taken = await sql<Row>(
    "select id from subjects where owner = $1 and stage = $2 and name = $3",
    [viewer.sub, viewer.stage, name],
  );
  if (taken.length > 0) throw new LibraryError(409, "已有同名科目");
  const rows = await sql<Row>(
    `insert into subjects (id, owner, stage, name)
     values ($1, $2, $3, $4)
     returning id, name, created_at, updated_at`,
    [crypto.randomUUID(), viewer.sub, viewer.stage, name],
  );
  return mapSubject({ ...rows[0], item_count: 0 });
}

export async function renameSubject(viewer: Viewer, id: string, name: string): Promise<Subject> {
  await adoptSharedLibrary(viewer.stage);
  const subjectId = parseSubjectId(id);
  if (!subjectId.ok) throw new LibraryError(404, "找不到这个科目");
  const taken = await sql<Row>(
    "select id from subjects where owner = $1 and stage = $2 and name = $3 and id <> $4",
    [viewer.sub, viewer.stage, name, subjectId.value],
  );
  if (taken.length > 0) throw new LibraryError(409, "已有同名科目");
  const rows = await sql<Row>(
    `update subjects
      set name = $4, updated_at = now()
      where id = $1 and owner = $2 and stage = $3
      returning id, name, created_at, updated_at`,
    [subjectId.value, viewer.sub, viewer.stage, name],
  );
  if (rows.length === 0) throw new LibraryError(404, "找不到这个科目");
  const counts = await sql<Row>(
    "select count(*)::int as item_count from items where subject_id = $1 and owner = $2 and stage = $3",
    [subjectId.value, viewer.sub, viewer.stage],
  );
  return mapSubject({ ...rows[0], item_count: counts[0]?.item_count ?? 0 });
}

export async function deleteSubject(viewer: Viewer, id: string): Promise<void> {
  await adoptSharedLibrary(viewer.stage);
  const subjectId = parseSubjectId(id);
  if (!subjectId.ok) throw new LibraryError(404, "找不到这个科目");
  const rows = await sql<Row>(
    `with removed_items as (
      delete from items
      where subject_id = $1 and owner = $2 and stage = $3
      returning id
    )
    delete from subjects
    where id = $1 and owner = $2 and stage = $3
    returning id`,
    [subjectId.value, viewer.sub, viewer.stage],
  );
  if (rows.length === 0) throw new LibraryError(404, "找不到这个科目");
}

const ITEM_RETURNING = `id, subject_id, title, kind, body, tags, created_at, updated_at`;

export async function createItem(viewer: Viewer, input: ItemInput): Promise<LibraryItem> {
  await adoptSharedLibrary(viewer.stage);
  if ((await countRows("select count(*)::int as count from items where owner = $1 and stage = $2", viewer)) >= ITEM_LIMIT) {
    throw new LibraryError(400, "资料太多了，先删除一些再添加。");
  }
  const rows = await sql<Row>(
    `with created as (
      insert into items (id, owner, stage, subject_id, title, kind, body, tags)
      select $1, $2, $3, subjects.id, $4, $5, $6, cast($7 as jsonb)
      from subjects
      where subjects.id = $8 and subjects.owner = $2 and subjects.stage = $3
      returning ${ITEM_RETURNING}
    )
    select created.*, subjects.name as subject_name
    from created
    join subjects on subjects.id = created.subject_id`,
    [
      crypto.randomUUID(),
      viewer.sub,
      viewer.stage,
      input.title,
      input.kind,
      input.body,
      JSON.stringify(input.tags),
      input.subjectId,
    ],
  );
  if (rows.length === 0) throw new LibraryError(400, "请选择一个科目");
  return mapItem(rows[0]);
}

export async function updateItem(viewer: Viewer, id: string, input: ItemInput): Promise<LibraryItem> {
  await adoptSharedLibrary(viewer.stage);
  const itemId = parseSubjectId(id);
  if (!itemId.ok) throw new LibraryError(404, "找不到这份资料");
  const existing = await sql<Row>(
    "select id from items where id = $1 and owner = $2 and stage = $3",
    [itemId.value, viewer.sub, viewer.stage],
  );
  if (existing.length === 0) throw new LibraryError(404, "找不到这份资料");
  const rows = await sql<Row>(
    `with updated as (
      update items
      set subject_id = $4,
          title = $5,
          kind = $6,
          body = $7,
          tags = cast($8 as jsonb),
          updated_at = now()
      where items.id = $1
        and items.owner = $2
        and items.stage = $3
        and exists (
          select 1 from subjects
          where subjects.id = $4
            and subjects.owner = items.owner
            and subjects.stage = items.stage
        )
      returning ${ITEM_RETURNING}
    )
    select updated.*, subjects.name as subject_name
    from updated
    join subjects on subjects.id = updated.subject_id`,
    [
      itemId.value,
      viewer.sub,
      viewer.stage,
      input.subjectId,
      input.title,
      input.kind,
      input.body,
      JSON.stringify(input.tags),
    ],
  );
  if (rows.length === 0) throw new LibraryError(400, "请选择一个科目");
  return mapItem(rows[0]);
}

export async function deleteItem(viewer: Viewer, id: string): Promise<void> {
  await adoptSharedLibrary(viewer.stage);
  const itemId = parseSubjectId(id);
  if (!itemId.ok) throw new LibraryError(404, "找不到这份资料");
  const rows = await sql<Row>(
    "delete from items where id = $1 and owner = $2 and stage = $3 returning id",
    [itemId.value, viewer.sub, viewer.stage],
  );
  if (rows.length === 0) throw new LibraryError(404, "找不到这份资料");
}
