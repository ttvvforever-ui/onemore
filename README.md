# 资料库

按科目保存学习笔记和链接。打开链接的人看到同一份资料。已发布的站点把数据放在应用自己的 Postgres 里；本地没有 `DATABASE_URL` 时使用 PGlite（目录 `.pglite/`）。曾经打开过的页面，在断网后可以阅读上次载入的内容。

```bash
env -u DATABASE_URL npm run dev
```
