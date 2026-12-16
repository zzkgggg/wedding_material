# 婚策创意 Agent · STEP 01

> 状态：已在工作室 Mac 本机启用 | 核验日期：2026-12-17 | 对应提交：`718c4f83` 及其只读登录配置变更

## 从收件到使用

管理员在 `/agent` 的「模型与权限」中勾选策划师。授权成员共享工作室全部婚策资料。撤销后新的 API 请求返回 404。账号禁用、授权失效、来源或大纲版本变化时，执行器拒绝继续提交旧结果。素材库权限不会隐式授予婚策权限。

1. 「更新」扫描私有 `survey/survey_list/`。每页批量比对键、提交编号和 ETag。只下载变化的 ZIP，已有路径和提交编号必须同时匹配。冲突时保留原问卷并报告失败。R2 原件始终只读。单项错误可重试。
2. 点姓名按章节阅读。受限内容只供策划师查看。原件保存在本地私有桶的 `wedding/` 前缀，附件索引引用 ZIP 内字节范围。原图以附件下载，预览按需读取 JPEG。其他媒体可下载。
3. 从一份问卷点「生成访谈大纲」自动创建项目，也可在「新建项目」中手选双方。一个项目对应一位或两位新人，已关联的答卷须从原项目调整归属。A/B 按内部 ID 排序，不代表性别。问卷变化保留原快照，既有大纲显示过期提示。
4. 核对双方、模型、允许发送的图文和排除项。真正取得对方同意后才能确认。每次生成均需确认，讨论沿用那版的模型和证据。即使使用本机 Codex，允许的内容也会发到远程模型。请勿在手改和对话中重新录入受限资料。
5. 选择节点查看原题、讨论、修改或深挖。采纳和手改创建新版本。历史恢复也创建新版本。大纲预览由当前已保存版本生成，可复制 Markdown。

## 服务装配

- 网页走 `/api/wedding` 的浏览器认证与来源校验，API 按认证主体推导工作区，独立校验管理员或策划师授权。数据库目标、MinIO 目标沿用本地安全检查。R2 只经外部收件适配器访问。
- PostgreSQL 的 WeddingQuestionnaire 保存当前身份与项目归属，WeddingSnapshot 固定该次提交的答案列表，WeddingAttachment 定位附件。WeddingOutline 按版本保存证据与节点。WeddingRun 记录任务、检查点、节点讨论、建议与采纳版本。WeddingAgentSettings 和 WeddingAccessGrant 持有工作区级配置。
- 独立 wedding-worker 使用两条执行循环分别处理 SYNC、GENERATE / DISCUSS。数据库租约 60 秒，15 秒续约，过期可接管。每项目同时一个运行，更新收件独立合并。Mac 离线不领取 Codex 任务。单次外部调用中断可能重新请求，发布受租约与版本保护。
- 临时工作流 interview-v1 从获准的题号、图文建立证据，再生成主题、故事、主问题和条件追问，最后做相同问题去重与排序。每批保存检查点。推测和信息缺口单列。后续正式章节映射及深度规则在工作流模块调整，当前没有固定 P00–P07 或访谈后审核。

## 配置与启用

先备份 PostgreSQL 和私有 MinIO（包括 `wedding/`），按现有部署手册完成预检及 API、网页和增量迁移。准备独立的服务器秘密文件，权限 0600，禁止提交。使用 Node 22.23 以上的 22.x，容器自带 cf 1.1.0。工作室 Mac 应已登录 Codex CLI。上线前由工作室核对账号、使用范围和数据处理约定。

| 变量                                            | 运行位置与用途                                                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| WEDDING_CF_ACCOUNT_ID、WEDDING_CF_TOKEN         | 仅后台容器。配置指定账号的专用 Cloudflare API Token，限 R2 列举和读取；不得把可写开发凭据交给应用。桶和前缀固定。                                      |
| WEDDING_RUNNER_TOKEN                            | Mac 和后台容器共享的独立随机令牌，至少 32 个字符。缺失时不启动桥接。                                                                                   |
| WEDDING_RUNNER_PORT                             | 主机 loopback 端口，默认 37921。Mac 以同一端口领取任务，异机部署经私有 SSH 本地端口转发，禁止映射到公网网关。                                          |
| WEDDING_COMPATIBLE_URL、WEDDING_COMPATIBLE_KEY  | 可选，仅后台容器。填写完整 HTTPS Chat Completions 地址及专用密钥。首版可配置一个兼容端点及多个模型。更换服务商须建立新模型配置并重新确认，停用旧配置。 |
| WEDDING_IMAGE_BATCH、WEDDING_CONTEXT_CHARS      | 默认 4 张 / 40000 字符的组批目标。限制同时解码预览和模型上下文开销，自动分组，不截断单条回答。超长单项超出模型能力时会提示重试。                       |
| WEDDING_CF_TIMEOUT_MS、WEDDING_MODEL_TIMEOUT_MS | 默认 180000 / 600000 毫秒。释放卡住的外部命令和模型调用。模型超时同步配置到 Mac。失败任务可重试。                                                      |
| WEDDING_RESULT_BYTES                            | 默认 8388608，限制单次模型返回及解析缓冲。Mac 和后台使用相同值。超出后中止本次结果并保留已完成阶段。                                                   |

上游问卷协议为未压缩 UTF-8 ZIP，单包最多 100 MiB、1024 项（含一份 Markdown）。这些是既有收件站格式常量，变更需同步调整解析器。验证头、目录、相对路径、CRC 和附件对应关系。处理失败显示于同步回执，不限制一个更新可以收取的总数。

当标准服务与迁移已就绪，在项目根目录加载上述后台变量，再单独运行以下命令。该叠加文件须随每次应用升级一起重建。

```sh
docker compose --env-file .env -f deploy/docker-compose.yml -f deploy/docker-compose.wedding.yml config --quiet
docker compose --env-file .env -f deploy/docker-compose.yml -f deploy/docker-compose.wedding.yml up -d --build --no-deps wedding-worker
```

在 Mac 上只向本进程注入桥接令牌及需要覆盖的端口、超时和结果配置，运行 `node scripts/wedding/codex-runner.mjs`。它不需要数据库、MinIO 或 Cloudflare 凭据。检查「模型与权限」中的收件配置、Mac 心跳，再用已授权测试材料验证同步和生成。显示已配置仅表示变量齐全，实际可用性以运行回执为准。

回退时先停止 Mac 执行进程及 wedding-worker，再回退应用镜像。保留新增表、历史版本及原始对象，不执行删表或清空收件箱。恢复时先确认工作区、备份和迁移一致，再重启执行器。

## 工作室 Mac 现用配置

网页入口为 [本机婚策工作区](http://localhost:8180/agent)。本机已有基础 Compose 栈。此次启用沿用其 loopback 入口，未启用 Compose 公网隧道。主机登录用户的 `~/.config/yiwan-wedding/` 仅限本人访问。该目录和备份均不入库。

- 在基础 Compose 与婚策叠加文件之后，加载 `deploy/docker-compose.wedding.oauth.yml`。它将 `WEDDING_CF_AUTH` 设为 `oauth`，清空备用 API Token，仅向婚策容器挂载专用的 `WEDDING_CF_CONFIG_DIR`。容器能写入该目录供 cf 续期。不要挂载开发账号目录。
- 本机 `service.env` 指定账号和独立的 `inbox` 目录，`runner.env` 保存随机桥接令牌。启动助手 `~/.config/yiwan-wedding/compose` 读取这些文件。用 `~/.config/yiwan-wedding/compose ps` 检查状态。升级主站后运行 `~/.config/yiwan-wedding/compose up -d --build --no-deps wedding-worker`。不要把展开后的 Compose 配置发给他人。
- 运行 `launchctl print "gui/$(id -u)/com.yiwan.studio.wedding-codex"` 查看用户级任务。LaunchAgent 在登录时启动，失败自动重启。后台和执行进程使用回环端口 37921。Mac 休眠、用户注销或 Codex 登录失效会影响模型任务。状态灯只表示进程在线。
- cf 登录对选定账号具有 R2 读取权限。适配器只访问 `survey` 桶的 `survey_list/`。独立账号配置没有写入权限。Cloudflare 设备授权被撤销时，以下操作只更新专用登录。应由账号所有者在官方页面批准，任何令牌或验证码都不要提交到仓库。

```sh
W="$HOME/.config/yiwan-wedding"
"$W/compose" stop wedding-worker
"$W/compose" run --rm --no-deps --entrypoint cf wedding-worker auth login --force --no-use-keyring --no-browser --scopes account:read workers-r2.read workers-r2-bucket-item.read user:read
"$W/compose" up -d --no-deps wedding-worker
```

本机首次收件通过网页登录后触发，新增 4 份独立提交，4 张图片预览可解码。第二次全部跳过，未产生生成或讨论任务。无跨站同步删除。

## 已验证成本

隔离 PostgreSQL、模拟收件和对象接口，一页 5 份纯文字 ZIP 的对账与发布实测 26 次 Prisma 查询事件、5 个发布事务、5 次 GET、5 次 PUT。无变化再跑 1 次查询，0 个发布事务、0 次正文 GET、0 次对象 PUT。测试只计同步处理，未计 HTTP 认证、队列领取、进度写入和心跳。真实 MinIO 隔离环境另跑 3 份虚构问卷、1 张图片，首次下载 3 包，二次没有新下载。

按代码推算，更新一次请求入队，后台按页 LIST 至空页，每包最多一次正文下载和一次原件 PUT，每张可解码图片一次预览 PUT，附件索引整包批量插入。图片生成每次读相应预览，模型调用随图文分组变化，常规未分批为每组图片一次及四层生成各一次。单节点讨论一次模型调用，不重传原件。采纳和手改一次事务，不调用模型。收件列表有活跃任务时每 2.5 秒共享一次服务状态查询（配置、最近同步、活跃项目摘要各 1 条 SQL），无活动时 20 秒一次。工作台按运行编号每 2.5 秒取检查点，并每 30 秒校准当前项目。终态对账当前页面或项目，前述数字不计登录及授权查询。完整回归见 `npm run test:library-integration`。

## 首版验收口径

- 在一次性数据库和私有 MinIO 上用虚构问卷走完整流程。开发验收使用与问卷站协议一致的测试 ZIP。正式收件单独通过只读登录核验，未把真实问卷提交给模型。
- 本机 Codex 实测双人问卷加一张授权图片，生成 19 个节点。节点采纳后子节点未重复，手改与恢复均保留历史。另测单人无图排队，Mac 上线后生成 7 个节点。节点数随资料和模型变化。
- Chrome 窄屏 390 × 610，单人项目重新生成期间观测到 20 次状态请求，列表含首屏共 2 次请求。由「进度」变为「查看」后，滚动位置仍为 100 像素。另以 390 × 844 核对树状列表和讨论抽屉。
- 使用本地 HTTPS 模拟服务验证兼容接口的鉴权、图片载荷、结构化请求和返回体边界。第三方模型能力、费用和数据处理约定需按实际端点核对。
- 自动回归覆盖同名答卷、损坏 ZIP 与单项重试、提交编号冲突、权限过滤、过期租约、中断接续和旧建议覆盖冲突。用 `npm run db:guard` 核对目标后运行 `npm run test:library-integration`，由测试脚本创建一次性数据库。禁止在日常工作区执行测试导入。
- 全库集成测试还包含素材视频转码。在 Mac 上可通过 `FFMPEG_PATH` 和 `FFPROBE_PATH` 指定测试进程使用的可执行文件，实测 FFmpeg / FFprobe 8.1.3 能完成转码。4.4 不支持当前的 `fps=source_fps`。婚策 Mac 执行器无需这两个程序。
