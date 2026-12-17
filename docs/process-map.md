# 进程与执行宿主（Process map）

> 状态：现行 | 核验日期：2026-12-17 | 对应提交：基于 `2ade198b` 的问卷自动筛选变更
>
> 本文说明代码里的各个进程、入口和职责边界。部署与启停步骤见
> [operations-runbook](operations-runbook.md)。

| 进程            | 代码入口                                   | 运行位置                                           | 启动 / 更新                                                          | 负责                                                                                                       | 不负责                                               |
| --------------- | ------------------------------------------ | -------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| API             | `apps/api/src/main.ts`                     | Compose `api`                                      | 构建 API 镜像；本地 `npm run start:dev --workspace @sekereagle/api`  | 认证、owner 隔离、查询、上传受理、任务查询、agent 申请读取与提交                                           | 不领取媒体任务、不跑后台轮询、不解码整份原图         |
| wedding-worker  | `apps/api/src/wedding-worker.ts`           | 可选 Compose `wedding-worker`                      | [独立叠加文件](wedding-agent.md#配置与启用)                          | 领取 SYNC、GENERATE、DISCUSS、REVISE（V2 洞察局部修订），按问卷标记筛选并校验租约，读 R2，写私有原件与大纲 | 不领取图库任务，不将问卷发布为素材                   |
| 婚策 Mac 执行器 | `scripts/wedding/codex-runner.mjs`         | 已登录 Codex 的 Mac                                | `node scripts/wedding/codex-runner.mjs`                              | 通过本地令牌领取单次结构化调用                                                                             | 不持有数据库或收件凭据                               |
| operations      | `apps/api/src/asset-operation-executor.ts` | Compose `operations`（同 API 镜像，独立进程）      | `npm run start:operations --workspace @sekereagle/api`               | 用户批量操作、上传终结、恢复、维护、查重、整理审批的审批执行（`LIBRARY_AGENT_*` 命令）                     | 不提供 HTTP；不执行媒体渲染                          |
| share-renderer  | `apps/api/src/library-share-renderer.ts`   | Compose `share-renderer`（同 API 镜像，独立进程）  | `node apps/api/dist/library-share-renderer.js`                       | 领取 `LibraryShareRender` 分享图任务；解码/编码并发布永久 `SHARE_JPEG` 衍生图                              | 不提供 HTTP；不处理常规图库媒体任务                  |
| library-reader  | `apps/api/src/library-reader.ts`           | 可选 Compose `library-reader`                      | 叠加 `deploy/docker-compose.library-reader.yml`；内部端口 3001       | 可重建的内存读取投影；智能文件夹、语义与颜色等筛选分页                                                     | 不拥有业务写入、不跑模型                             |
| worker          | `apps/worker/src/main.ts`                  | Compose `worker`                                   | 构建 worker 镜像；支持 `EAGLE_PROCESSING_JOB_KINDS` 按需裁剪任务清单 | 领取缩略图、预览、成片、探测、颜色、金字塔、视频、向量、编辑成片、清理任务                                 | 不改写已提交的业务事实；不提供 HTTP                  |
| CUDA 向量宿主   | `services/cuda-embedding/sekereagle_cuda`  | 可选独立 GPU 宿主                                  | 配置 `MLX_EMBEDDING_URL` 与 `MLX_EMBEDDING_TOKEN`                    | API 文字搜索与 worker `GENERATE_EMBEDDING` 的图片/文字向量                                                 | 不持有数据库/S3 凭据、不领取业务队列、不解码库内原图 |
| gateway / web   | `deploy/docker-compose.yml`、`apps/web`    | Compose `gateway`、`web`（可选叠加 `cloudflared`） | `npm run deploy` 或 `npm run deploy:cloudflare`                      | 同源反向代理、静态网页与 Cloudflare Tunnel 接入                                                            | 不承载业务规则                                       |

## 退役能力在代码中的形态

- **原生客户端**：安卓与桌面客户端已删除，网页端为唯一客户端；`retired-native-clients` 门禁禁止页面桥接、自定义协议、返回键事件桥接与客户端依赖回流。
- **人脸与跨模式发送**：`services/photo-face`、`EagleLibraryTransferService` 与 `SEND` 操作类型已删除；worker 拒绝在 `EAGLE_PROCESSING_JOB_KINDS` 中出现 `ANALYZE_PHOTO_FACES`。
- **照片 agent**：`apps/api/src/photos` 已退役；现存的整理审批框架见 [library-agent](library-agent.md)。
- **照片图库遗留行**：`LibraryMode` 枚举保留 `PHOTO` 值只为读取旧库行与清理工具；worker 对该模式仅领取 `PURGE_ASSET`。

## 核心隔离边界

1. **operations ≠ library-reader**：operations 执行用户批量操作、上传终结、恢复和维护；library-reader 只提供可重建的读取投影。两者都不在 API 进程内运行。
2. **share-renderer ≠ worker**：share-renderer 只领取 `LibraryShareRender` 的交互式分享图任务（固定并发 1）；worker 领取持久媒体任务。
3. **API 只受理，不轮询**：耗时写入、扫描和渲染必须进入独立进程／队列；operations 服务在 API 模块中保持惰性。
4. **worker 规则单源**：任务种类、家族、车道和处理器版本从 `packages/library-core` 的 `MEDIA_TASK_DESCRIPTORS` / `MEDIA_FAMILY_RULES` 导出。

## 更新顺序

1. 先执行预检（`npm run deploy:check` 或 `npm run deploy:cloudflare:check`）与备份。
2. 停止写入服务，执行数据库迁移（迁移失败不自动回退数据库）。
3. 启动更新后的镜像，核验 `/api/health/ready` 与真实浏览器核心路径。
