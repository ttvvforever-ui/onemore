"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { ItemInput, ItemKind, LibraryItem, LibrarySnapshot, Subject } from "@/lib/types";
import { parseItem, parseSubjectName, safeHref } from "@/lib/validate";

type Panel =
  | { type: "none" }
  | { type: "create" }
  | { type: "read"; id: string }
  | { type: "edit"; id: string };

const timeFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "long",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return timeFormat.format(date);
}

function filterSnapshot(full: LibrarySnapshot, subjectId: string | null, query: string): LibrarySnapshot {
  const needle = query.trim().toLocaleLowerCase("zh-CN");
  const items = full.items.filter((item) => {
    if (subjectId && item.subjectId !== subjectId) return false;
    if (needle === "") return true;
    const haystack = [item.title, item.body, ...item.tags].join("\n").toLocaleLowerCase("zh-CN");
    return haystack.includes(needle);
  });
  return { subjects: full.subjects, items, truncated: false };
}

async function readCachedLibrary(): Promise<LibrarySnapshot | null> {
  if (!("caches" in window)) return null;
  const cached = (await caches.match("/api/library?", { ignoreVary: true }))
    ?? (await caches.match("/api/library", { ignoreVary: true }));
  if (!cached) return null;
  try {
    return (await cached.json()) as LibrarySnapshot;
  } catch {
    return null;
  }
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error !== "unauthorized" && body.error !== "forbidden") {
      return body.error;
    }
  } catch {
    /* The response had no JSON message. */
  }
  if (response.status === 401) return "需要登录后才能使用资料库。";
  if (response.status === 403) return "无法提交这次修改。";
  return "操作没有完成，请稍后再试。";
}

async function sendJson(url: string, method: string, body?: unknown): Promise<Response> {
  return fetch(url, {
    method,
    cache: "no-store",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function excerpt(item: LibraryItem): string {
  if (item.kind === "link") {
    const href = safeHref(item.body);
    if (href === null) return item.body;
    const url = new URL(href);
    const path = url.pathname === "/" ? "" : url.pathname;
    return url.host + path;
  }
  const flat = item.body.replace(/\s+/g, " ").trim();
  if (flat === "") return "没有正文";
  return [...flat].length > 72 ? `${[...flat].slice(0, 72).join("")}…` : flat;
}

export function LibraryApp() {
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null);
  const [offline, setOffline] = useState(false);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>({ type: "none" });
  const [active, setActive] = useState<LibraryItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [confirmSubject, setConfirmSubject] = useState(false);
  const [confirmItem, setConfirmItem] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js");
    const sync = () => {
      const next = !navigator.onLine;
      setOffline(next);
      if (!next) setVersion((value) => value + 1);
    };
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    setOffline(!navigator.onLine);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const delay = query.trim() === "" ? 0 : 250;
    const timer = window.setTimeout(() => {
      void (async () => {
        setLoading(true);
        try {
          const params = new URLSearchParams();
          if (subjectId) params.set("subjectId", subjectId);
          if (query.trim()) params.set("q", query.trim());
          const response = await fetch(`/api/library?${params}`, {
            cache: "no-store",
            signal: controller.signal,
          });
          if (!response.ok) {
            setLoadError(await errorMessage(response));
            return;
          }
          const data = (await response.json()) as LibrarySnapshot;
          if (controller.signal.aborted) return;
          setSnapshot(data);
          setLoadError(null);
          setOffline(!navigator.onLine);
          if (subjectId || query.trim()) void fetch("/api/library?", { cache: "no-store" });
        } catch (error) {
          if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
          const cached = await readCachedLibrary();
          if (cached && !controller.signal.aborted) {
            setSnapshot(filterSnapshot(cached, subjectId, query));
            setOffline(true);
            setLoadError(null);
            return;
          }
          setLoadError("读取失败，请重试。");
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      })();
    }, delay);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [subjectId, query, version]);

  useEffect(() => {
    if (!snapshot || panel.type === "none" || panel.type === "create") return;
    const fresh = snapshot.items.find((item) => item.id === panel.id);
    if (fresh) setActive(fresh);
  }, [snapshot, panel]);

  const subjects = snapshot?.subjects ?? [];
  const items = snapshot?.items ?? [];
  const selected = subjects.find((subject) => subject.id === subjectId) ?? null;
  const detailOpen = panel.type !== "none";

  function openItem(item: LibraryItem, type: "read" | "edit") {
    setActive(item);
    setConfirmItem(false);
    setPanel({ type, id: item.id });
  }

  async function addSubject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (offline) {
      setSubjectError("现在没有网络，无法保存。");
      return;
    }
    const form = event.currentTarget;
    const name = parseSubjectName(new FormData(form).get("name"));
    if (!name.ok) {
      setSubjectError(name.error);
      return;
    }
    setBusy(true);
    setSubjectError(null);
    try {
      const response = await sendJson("/api/subjects", "POST", { name: name.value });
      if (!response.ok) {
        setSubjectError(await errorMessage(response));
        return;
      }
      const body = (await response.json()) as { subject: Subject };
      form.reset();
      setSubjectId(body.subject.id);
      setVersion((value) => value + 1);
    } catch {
      setSubjectError("操作没有完成，请稍后再试。");
    } finally {
      setBusy(false);
    }
  }

  async function saveRename() {
    if (!selected) return;
    if (offline) {
      setSubjectError("现在没有网络，无法保存。");
      return;
    }
    const name = parseSubjectName(renameValue);
    if (!name.ok) {
      setSubjectError(name.error);
      return;
    }
    setBusy(true);
    setSubjectError(null);
    try {
      const response = await sendJson(`/api/subjects/${selected.id}`, "PATCH", { name: name.value });
      if (!response.ok) {
        setSubjectError(await errorMessage(response));
        return;
      }
      setRenaming(false);
      setVersion((value) => value + 1);
    } catch {
      setSubjectError("操作没有完成，请稍后再试。");
    } finally {
      setBusy(false);
    }
  }

  async function removeSubject() {
    if (!selected) return;
    if (offline) {
      setSubjectError("现在没有网络，无法保存。");
      return;
    }
    setBusy(true);
    setSubjectError(null);
    try {
      const response = await sendJson(`/api/subjects/${selected.id}`, "DELETE");
      if (!response.ok) {
        setSubjectError(await errorMessage(response));
        return;
      }
      setConfirmSubject(false);
      setRenaming(false);
      setSubjectId(null);
      setPanel({ type: "none" });
      setActive(null);
      setVersion((value) => value + 1);
    } catch {
      setSubjectError("操作没有完成，请稍后再试。");
    } finally {
      setBusy(false);
    }
  }

  async function saveItem(input: ItemInput, id: string | null): Promise<string | null> {
    if (offline) return "现在没有网络，无法保存。";
    setBusy(true);
    try {
      const response = await sendJson(id ? `/api/items/${id}` : "/api/items", id ? "PATCH" : "POST", input);
      if (!response.ok) return errorMessage(response);
      const body = (await response.json()) as { item: LibraryItem };
      setActive(body.item);
      setPanel({ type: "read", id: body.item.id });
      setVersion((value) => value + 1);
      return null;
    } catch {
      return "操作没有完成，请稍后再试。";
    } finally {
      setBusy(false);
    }
  }

  async function removeItem() {
    if (!active) return;
    if (offline) {
      setLoadError("现在没有网络，无法保存。");
      return;
    }
    setBusy(true);
    try {
      const response = await sendJson(`/api/items/${active.id}`, "DELETE");
      if (!response.ok) {
        setLoadError(await errorMessage(response));
        return;
      }
      setConfirmItem(false);
      setPanel({ type: "none" });
      setActive(null);
      setVersion((value) => value + 1);
    } finally {
      setBusy(false);
    }
  }

  const heading = selected ? selected.name : "全部资料";
  const trimmedQuery = query.trim();

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="side-head">
          <h2>科目</h2>
        </div>
        <div className="sidebar-body">
          <button
            type="button"
            className={subjectId === null ? "all-button active" : "all-button"}
            onClick={() => {
              setSubjectId(null);
              setRenaming(false);
              setConfirmSubject(false);
            }}
          >
            <span>全部</span>
            <small>{subjects.reduce((sum, subject) => sum + subject.itemCount, 0)}</small>
          </button>
          {subjects.length === 0 ? <p className="empty">还没有科目。</p> : null}
          <ul className="subject-list">
            {subjects.map((subject) => {
              const activeSubject = subject.id === subjectId;
              return (
                <li key={subject.id} className={activeSubject ? "subject-row active" : "subject-row"}>
                  {activeSubject && renaming ? (
                    <form
                      className="rename-row"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void saveRename();
                      }}
                    >
                      <input
                        aria-label="科目名称"
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                        maxLength={40}
                      />
                      <button className="tiny" type="submit" disabled={busy}>
                        保存名称
                      </button>
                    </form>
                  ) : (
                    <button type="button" className="subject-name" onClick={() => chooseSubject(subject.id)}>
                      <span>{subject.name}</span>
                      <small>{subject.itemCount}</small>
                    </button>
                  )}
                  {activeSubject && !renaming ? (
                    <>
                      <button
                        type="button"
                        className="tiny"
                        onClick={() => {
                          setRenaming(true);
                          setRenameValue(subject.name);
                          setConfirmSubject(false);
                        }}
                      >
                        改名
                      </button>
                      {confirmSubject ? (
                        <button type="button" className="tiny danger" disabled={busy} onClick={() => void removeSubject()}>
                          确认删除
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="tiny danger"
                          onClick={() => setConfirmSubject(true)}
                        >
                          删除
                        </button>
                      )}
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
        <div className="compact-subjects sidebar-foot">
          <label className="field">
            <span>当前科目</span>
            <select
              value={subjectId ?? ""}
              onChange={(event) => {
                setSubjectId(event.target.value === "" ? null : event.target.value);
                setRenaming(false);
                setConfirmSubject(false);
              }}
            >
              <option value="">全部</option>
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}（{subject.itemCount}）
                </option>
              ))}
            </select>
          </label>
          {selected ? (
            <div className="compact-actions">
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  setRenaming((value) => !value);
                  setRenameValue(selected.name);
                  setConfirmSubject(false);
                }}
              >
                改名
              </button>
              {confirmSubject ? (
                <button type="button" className="text-danger" disabled={busy} onClick={() => void removeSubject()}>
                  确认删除科目
                </button>
              ) : (
                <button type="button" className="text-danger" onClick={() => setConfirmSubject(true)}>
                  删除科目
                </button>
              )}
            </div>
          ) : null}
          {selected && renaming ? (
            <form
              className="field"
              onSubmit={(event) => {
                event.preventDefault();
                void saveRename();
              }}
            >
              <span>新的名称</span>
              <input
                aria-label="新的名称"
                value={renameValue}
                onChange={(event) => setRenameValue(event.target.value)}
                maxLength={40}
              />
              <button className="button" type="submit" disabled={busy}>
                保存名称
              </button>
            </form>
          ) : null}
        </div>
        <form className="sidebar-foot" onSubmit={(event) => void addSubject(event)}>
          <label className="field">
            <span>新科目</span>
            <input name="name" type="text" placeholder="例如：线性代数" maxLength={40} autoComplete="off" />
          </label>
          {subjectError ? <p className="form-error">{subjectError}</p> : null}
          {confirmSubject && selected ? (
            <p className="confirm-copy">删除「{selected.name}」会同时删除其中的 {selected.itemCount} 条资料。</p>
          ) : null}
          <button className="button" type="submit" disabled={busy}>
            添加科目
          </button>
        </form>
      </aside>
      <div className="main">
        <header className="topbar">
          <h1>资料库</h1>
          <p className="viewer">打开这个链接的人看到同一份资料</p>
        </header>
        {offline ? (
          <div className="banner" role="status">
            <span>当前没有网络。下面是上次打开时保存的资料，只能阅读。添加和修改需要重新联网。</span>
          </div>
        ) : null}
        {loadError ? (
          <div className="banner" role="alert">
            <span>{loadError}</span>
            <button type="button" className="quiet" onClick={() => setVersion((value) => value + 1)}>
              重试
            </button>
          </div>
        ) : null}
        <div className="toolbar">
          <h2>{heading}</h2>
          <label className="search">
            <span className="sr-only">搜索标题、正文或标签</span>
            <input
              type="text"
              placeholder="搜索标题、正文或标签"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="搜索标题、正文或标签"
              autoComplete="off"
            />
          </label>
          <button
            type="button"
            className="button"
            disabled={subjects.length === 0}
            onClick={() => {
              setPanel({ type: "create" });
              setConfirmItem(false);
            }}
          >
            添加资料
          </button>
        </div>
        <div className={detailOpen ? "workspace detail-open" : "workspace solo"}>
          <section className="list-pane" aria-label="资料列表">
            {loading && snapshot === null ? <p className="status">正在读取资料…</p> : null}
            {!loading && subjects.length === 0 ? (
              <p className="empty">
                <strong>还没有科目。</strong>
                先填写一个科目名称，再把笔记和链接放进去。
              </p>
            ) : null}
            {subjects.length > 0 && items.length === 0 ? (
              <p className="empty">
                {trimmedQuery ? (
                  <>
                    没有找到与「<strong>{trimmedQuery}</strong>」匹配的资料。
                  </>
                ) : selected ? (
                  <>
                    <strong>{selected.name}</strong> 里还没有资料。
                  </>
                ) : (
                  <>
                    <strong>还没有资料。</strong>
                    记一条笔记，或收一个链接。
                  </>
                )}
              </p>
            ) : null}
            {items.length > 0 ? (
              <p className="status">
                {trimmedQuery ? `找到 ${items.length} 条` : `${items.length} 条`}
                {snapshot?.truncated ? "，只显示最近更新的 300 条" : ""}
                {loading ? " · 正在查找…" : ""}
              </p>
            ) : null}
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                className={active?.id === item.id && panel.type !== "create" ? "item-button active" : "item-button"}
                onClick={() => openItem(item, "read")}
              >
                <span className="item-top">
                  <span className={item.kind === "link" ? "pill link" : "pill note"}>
                    {item.kind === "link" ? "链接" : "笔记"}
                  </span>
                  <span className="meta">{item.subjectName}</span>
                </span>
                <strong>{item.title}</strong>
                <span className="excerpt">{excerpt(item)}</span>
                {item.tags.length > 0 ? (
                  <span className="tag-row">
                    {item.tags.map((tag) => (
                      <span className="tag" key={tag}>
                        {tag}
                      </span>
                    ))}
                  </span>
                ) : null}
                <span className="meta">更新于 {formatTime(item.updatedAt)}</span>
              </button>
            ))}
          </section>
          {panel.type !== "none" ? (
            <section className="detail-pane" aria-label="资料">
              <div className="back-row">
                <button type="button" className="quiet" onClick={() => setPanel({ type: "none" })}>
                  返回列表
                </button>
              </div>
              {panel.type === "create" || panel.type === "edit" ? (
                <ItemEditor
                  key={panel.type === "edit" ? panel.id : "create"}
                  subjects={subjects}
                  subjectId={panel.type === "edit" ? active?.subjectId ?? subjectId : subjectId}
                  item={panel.type === "edit" ? active : null}
                  busy={busy}
                  onCancel={() => {
                    if (panel.type === "edit" && active) setPanel({ type: "read", id: active.id });
                    else setPanel({ type: "none" });
                  }}
                  onSave={(input) => saveItem(input, panel.type === "edit" ? panel.id : null)}
                />
              ) : active ? (
                <article className="read">
                  <span className={active.kind === "link" ? "pill link" : "pill note"}>
                    {active.kind === "link" ? "链接" : "笔记"} · {active.subjectName}
                  </span>
                  <h3>{active.title}</h3>
                  {active.kind === "link" ? <LinkBody body={active.body} /> : <p className="note-body">{active.body || "没有正文"}</p>}
                  {active.tags.length > 0 ? (
                    <div className="tag-row">
                      {active.tags.map((tag) => (
                        <span className="tag" key={tag}>
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <p className="meta">
                    创建于 {formatTime(active.createdAt)} · 更新于 {formatTime(active.updatedAt)}
                  </p>
                  {confirmItem ? (
                    <p className="confirm-copy">删除后无法恢复。</p>
                  ) : null}
                  <div className="read-actions">
                    <button type="button" className="button" onClick={() => openItem(active, "edit")}>
                      编辑
                    </button>
                    {confirmItem ? (
                      <button type="button" className="text-danger" disabled={busy} onClick={() => void removeItem()}>
                        确认删除资料
                      </button>
                    ) : (
                      <button type="button" className="text-danger" onClick={() => setConfirmItem(true)}>
                        删除资料
                      </button>
                    )}
                    <button type="button" className="quiet" onClick={() => setPanel({ type: "none" })}>
                      关闭
                    </button>
                  </div>
                </article>
              ) : (
                <p className="status">正在打开…</p>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );

  function chooseSubject(id: string) {
    setSubjectId(id);
    setRenaming(false);
    setConfirmSubject(false);
    setSubjectError(null);
  }
}

function LinkBody({ body }: { body: string }) {
  const href = safeHref(body);
  if (href === null) return <p className="note-body">{body}</p>;
  return (
    <div className="link-block">
      <a href={href} target="_blank" rel="noreferrer noopener">
        打开链接
      </a>
      <p className="url-text">{href}</p>
    </div>
  );
}

function ItemEditor({
  subjects,
  subjectId,
  item,
  busy,
  onCancel,
  onSave,
}: {
  subjects: Subject[];
  subjectId: string | null;
  item: LibraryItem | null;
  busy: boolean;
  onCancel: () => void;
  onSave: (input: ItemInput) => Promise<string | null>;
}) {
  const [kind, setKind] = useState<ItemKind>(item?.kind ?? "note");
  const [title, setTitle] = useState(item?.title ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  const [tags, setTags] = useState(item?.tags.join("，") ?? "");
  const [chosenSubject, setChosenSubject] = useState(item?.subjectId ?? subjectId ?? subjects[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [field, setField] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseItem({ subjectId: chosenSubject, title, kind, body, tags });
    if (!parsed.ok) {
      setError(parsed.error);
      setField(parsed.field);
      return;
    }
    setError(null);
    const message = await onSave(parsed.value);
    if (message) {
      setError(message);
      setField(null);
    }
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)}>
      <h3>{item ? "编辑资料" : "新的资料"}</h3>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <label className="field">
        <span>科目</span>
        <select
          value={chosenSubject}
          aria-invalid={field === "subjectId"}
          onChange={(event) => setChosenSubject(event.target.value)}
        >
          {subjects.map((subject) => (
            <option key={subject.id} value={subject.id}>
              {subject.name}
            </option>
          ))}
        </select>
      </label>
      <div className="kind-switch">
        <label>
          <input type="radio" name="kind" checked={kind === "note"} onChange={() => setKind("note")} />
          笔记
        </label>
        <label>
          <input type="radio" name="kind" checked={kind === "link"} onChange={() => setKind("link")} />
          链接
        </label>
      </div>
      <label className="field">
        <span>标题</span>
        <input
          type="text"
          value={title}
          aria-invalid={field === "title"}
          maxLength={120}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <label className="field">
        <span>{kind === "link" ? "网址" : "正文"}</span>
        {kind === "link" ? (
          <input
            type="text"
            inputMode="url"
            placeholder="https://"
            value={body}
            aria-invalid={field === "body"}
            onChange={(event) => setBody(event.target.value)}
          />
        ) : (
          <textarea
            value={body}
            aria-invalid={field === "body"}
            placeholder="写下要点、定义或例题"
            onChange={(event) => setBody(event.target.value)}
          />
        )}
      </label>
      <label className="field">
        <span>标签（可选，用逗号分隔）</span>
        <input
          type="text"
          value={tags}
          aria-invalid={field === "tags"}
          placeholder="例如：公式，易错"
          onChange={(event) => setTags(event.target.value)}
        />
      </label>
      <div className="editor-actions">
        <button className="button" type="submit" disabled={busy}>
          保存
        </button>
        <button className="quiet" type="button" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}
