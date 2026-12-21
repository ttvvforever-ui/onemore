import type { ItemInput, ItemKind } from "./types";

const NAME_MAX = 40;
const TITLE_MAX = 120;
const NOTE_MAX = 20_000;
const URL_MAX = 2_000;
const TAG_MAX = 20;
const TAGS_MAX = 12;
const QUERY_MAX = 80;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type ParseOk<T> = { ok: true; value: T };
export type ParseNo = { ok: false; error: string; field: string };
export type Parsed<T> = ParseOk<T> | ParseNo;

function fail(field: string, error: string): ParseNo {
  return { ok: false, field, error };
}

function cleanLine(value: string): string {
  let out = "";
  for (const char of value.normalize("NFC")) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) {
      out += " ";
      continue;
    }
    out += char;
  }
  return out.replace(/\s+/g, " ").trim();
}

function cleanNote(value: string): string {
  let out = "";
  for (const char of value.normalize("NFC")) {
    if (char === "\r") continue;
    const code = char.codePointAt(0) ?? 0;
    if (char === "\n" || char === "\t") {
      out += char === "\n" ? "\n" : " ";
      continue;
    }
    if (code < 32 || code === 127) continue;
    out += char;
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

function lengthOf(value: string): number {
  return [...value].length;
}

export function parseSubjectName(value: unknown): Parsed<string> {
  if (typeof value !== "string") return fail("name", "请填写科目名称");
  const name = cleanLine(value);
  if (name === "") return fail("name", "请填写科目名称");
  if (lengthOf(name) > NAME_MAX) return fail("name", "科目名称请控制在 40 个字以内");
  return { ok: true, value: name };
}

export function parseSubjectId(value: unknown): Parsed<string> {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    return fail("subjectId", "请选择一个科目");
  }
  return { ok: true, value: value.toLowerCase() };
}

export function parseOptionalSubjectId(value: string | null): Parsed<string | null> {
  if (value === null || value.trim() === "") return { ok: true, value: null };
  const parsed = parseSubjectId(value);
  if (!parsed.ok) return fail("subjectId", "科目筛选无效");
  return parsed;
}

export function parseQuery(value: string | null): Parsed<string | null> {
  if (value === null) return { ok: true, value: null };
  const query = cleanLine(value);
  if (query === "") return { ok: true, value: null };
  if (lengthOf(query) > QUERY_MAX) return fail("q", "搜索内容请控制在 80 个字以内");
  return { ok: true, value: query };
}

export function likePattern(query: string): string {
  return `%${query.replace(/[!%_]/g, (char) => `!${char}`)}%`;
}

function parseTags(value: unknown): Parsed<string[]> {
  let parts: string[] = [];
  if (value === undefined || value === null || value === "") {
    parts = [];
  } else if (typeof value === "string") {
    parts = value.split(/[,，]/);
  } else if (Array.isArray(value)) {
    if (value.some((tag) => typeof tag !== "string")) return fail("tags", "标签格式不正确");
    parts = value as string[];
  } else {
    return fail("tags", "标签格式不正确");
  }
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const tag = cleanLine(part);
    if (tag === "") continue;
    if (lengthOf(tag) > TAG_MAX) return fail("tags", "单个标签请控制在 20 个字以内");
    const key = tag.toLocaleLowerCase("zh-CN");
    if (seen.has(key)) continue;
    if (tags.length >= TAGS_MAX) return fail("tags", "标签最多 12 个");
    seen.add(key);
    tags.push(tag);
  }
  return { ok: true, value: tags };
}

function parseKind(value: unknown): Parsed<ItemKind> {
  if (value === "note" || value === "link") return { ok: true, value };
  return fail("kind", "类型只能是笔记或链接");
}

function parseHttpUrl(value: string): Parsed<string> {
  const trimmed = value.normalize("NFC").trim();
  if (trimmed === "") return fail("body", "链接需要填写网址");
  if (lengthOf(trimmed) > URL_MAX) return fail("body", "网址过长");
  for (const char of trimmed) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) return fail("body", "请填写以 http 或 https 开头的网址");
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return fail("body", "请填写以 http 或 https 开头的网址");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return fail("body", "请填写以 http 或 https 开头的网址");
  }
  if (url.username !== "" || url.password !== "") {
    return fail("body", "网址里不能带账号或密码");
  }
  return { ok: true, value: url.toString() };
}

export function parseItem(value: unknown): Parsed<ItemInput> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return fail("title", "无法读取提交的内容");
  }
  const record = value as Record<string, unknown>;
  const subjectId = parseSubjectId(record.subjectId);
  if (!subjectId.ok) return subjectId;
  const kind = parseKind(record.kind);
  if (!kind.ok) return kind;
  if (typeof record.title !== "string") return fail("title", "请填写标题");
  const title = cleanLine(record.title);
  if (title === "") return fail("title", "请填写标题");
  if (lengthOf(title) > TITLE_MAX) return fail("title", "标题请控制在 120 个字以内");
  const tags = parseTags(record.tags);
  if (!tags.ok) return tags;
  if (typeof record.body !== "string") {
    return fail("body", kind.value === "link" ? "链接需要填写网址" : "正文格式不正确");
  }
  if (kind.value === "link") {
    const url = parseHttpUrl(record.body);
    if (!url.ok) return url;
    return {
      ok: true,
      value: { subjectId: subjectId.value, title, kind: kind.value, body: url.value, tags: tags.value },
    };
  }
  const body = cleanNote(record.body);
  if (lengthOf(body) > NOTE_MAX) return fail("body", "正文过长");
  return {
    ok: true,
    value: { subjectId: subjectId.value, title, kind: "note", body, tags: tags.value },
  };
}

export function safeHref(value: string): string | null {
  const parsed = parseHttpUrl(value);
  return parsed.ok ? parsed.value : null;
}
