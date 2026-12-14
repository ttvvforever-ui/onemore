# 资料库

按科目保存学习笔记和链接。已发布的站点把数据放在应用自己的 Postgres 里；本地没有 `DATABASE_URL` 时使用 PGlite（目录 `.pglite/`）。

```bash
env -u DATABASE_URL npm run dev
```
