# 接手入口（Start here）

> 状态：现行 | 核验日期：2026-12-15 | 对应提交：基于 `36458555` 的 STEP 01 变更
>
> 这份文档只回答三个问题：现在跑什么、先读什么、第一条命令是什么。具体设计边界见
> [architecture](architecture.md)，本地与 Cloudflare 部署方式见 [operations-runbook](operations-runbook.md)。

SekerGallery 是**公司内部多用户、自托管**的共享素材图库（导入托管，`LibraryMode = MATERIAL`，API 前缀
`/api/eagle`）。照片图库已退役：没有模式切换、照片专属视图或跨模式「发送到」。账号由管理员创建，
不对外公开注册，每个账号包含邮箱、密码和用户名。所有已登录成员共享同一份公司素材库（由服务端绑定
到共享工作区 `ownerId`），每份素材记录上传者（`uploadedById`）并在详情与查看器中展示上传者用户名；
协作编辑对所有登录成员开放，删除／回收／永久删除仅限上传者本人或管理员。产品只有网页端。

## 先读这 5 份

1. [`AGENTS.md`](../AGENTS.md)：红线、数据安全、提交与验收规则。
2. [product-frame.md](product-frame.md)：产品定位、优先级和“不做什么”。
3. [architecture.md](architecture.md)：只读 North star、能力归属和 Invariants。
4. [operations-runbook.md](operations-runbook.md)：本地 Docker 与 Cloudflare Tunnel 部署、诊断和停止。
5. [process-map.md](process-map.md)：各后台进程与执行边界。

需要查词时看 [glossary.md](glossary.md)；查路由和刷新入口时看
[route-map.md](route-map.md)、[refresh-map.md](refresh-map.md)。

## 核心进程

| 进程            | 代码入口                                   | 启动 / 更新                                                                  | 负责什么                                                       | 不负责什么                          |
| --------------- | ------------------------------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------- |
| API             | `apps/api/src/main.ts`                     | Compose `api`；本地 `npm run start:dev --workspace @sekereagle/api`          | 认证、owner 隔离、查询、上传受理、任务查询                     | 不执行后台轮询、不领取媒体任务      |
| wedding-worker  | `apps/api/src/wedding-worker.ts`           | [婚策部署](wedding-agent.md#配置与启用)                                      | 问卷同步、访谈生成和讨论的任务队列                             | 不执行素材任务                      |
| 婚策 Mac 执行器 | `scripts/wedding/codex-runner.mjs`         | `node scripts/wedding/codex-runner.mjs`                                      | 使用本机 Codex 登录执行结构化调用                              | 不读取数据库和 R2                   |
| operations      | `apps/api/src/asset-operation-executor.ts` | Compose `operations`；`npm run start:operations --workspace @sekereagle/api` | 用户批量操作、上传终结、恢复、维护、查重                       | 不提供 HTTP 接口                    |
| share-renderer  | `apps/api/src/library-share-renderer.ts`   | Compose `share-renderer`                                                     | 领取分享图渲染任务，生成永久 `SHARE_JPEG` 衍生图               | 不提供 HTTP、不领取常规媒体任务     |
| library-reader  | `apps/api/src/library-reader.ts`           | 可选叠加 `deploy/docker-compose.library-reader.yml`；内部端口 3001           | 可重建的内存读取投影、智能文件夹／颜色等筛选分页               | 不拥有业务写入或模型推理            |
| worker          | `apps/worker/src/main.ts`                  | Compose `worker`                                                             | 领取持久媒体任务：缩略图、预览、颜色、金字塔、向量、视频、清理 | 不改写已提交的业务事实；不提供 HTTP |
| gateway / web   | `deploy/docker-compose.yml`、`apps/web`    | Compose `gateway`、`web`（Cloudflare 模式叠加 `cloudflared`）                | 同源入口代理、静态网页与可选 Cloudflare Tunnel 接入            | 不承载业务规则                      |

## 第一条命令

已有 `.env` 时不要重跑 `env:create`；完整环境变量说明见 [environment-model](environment-model.md)。

```sh
npm ci
npm run db:generate
npm run env:create
npm run deploy:check
npm run deploy
```

接入 Cloudflare Tunnel 时，先在 `.env` 配置 `CLOUDFLARE_TUNNEL_TOKEN`、`SEKEREAGLE_PUBLIC_ORIGIN` 和 `SEKEREAGLE_PUBLIC_HOST`，再执行：

```sh
npm run deploy:cloudflare:check
npm run deploy:cloudflare
```

只想在本机跑源码：

```sh
npm run start:dev --workspace @sekereagle/api
npm run dev --workspace @sekereagle/web
```

## 验证

```sh
npm run smoke:auth
npm run smoke:eagle
npm run ci:check          # 完整门禁：lint、typecheck、test、build、contracts、架构、OSS
```

真实数据库与 MinIO 测试用 `npm run test:library-integration`；测试范围和额外依赖见
[testing.md](testing.md)。不要用单元测试冒充真实数据库或生产验收。

## 改代码前先确认

- 写操作走控制器 → `EagleAssetOperationService` 的 operations 队列，不要直接调用
  `EagleService` 的写方法。
- 素材库使用 `/api/eagle`，独立的[婚策工作区](wedding-agent.md)使用 `/api/wedding`。`/photos`、`/api/photos` 与照片专属能力已退役，
  不要在文档、路由或测试里重新引入。路由映射见 [route-map](route-map.md)。
- 新增进程、能力或任务种类时，同步更新本页的进程表、`library-capabilities.ts` 和
  `docs/library-sharing-gate.md` 的边界说明。
