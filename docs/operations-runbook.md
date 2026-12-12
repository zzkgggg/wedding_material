# 本机运行手册

> 状态：现行 | 核验日期：2026-12-12 | 对应提交：`refactor/material-only-library`（删除照片模块的改造，尚未推送）

> 本文用于新建本机开发／独立部署，不是当前用户图库的启动指令。现用图库在群晖；Mac 仍承担模型服务和业务执行器，具体以 [现用运行状态与交接](current-runtime.md) 为准，不要为诊断线上问题重新启动旧 Mac 图库。

## 首次启动

1. 运行 `npm run env:create` 生成权限为 `0600` 的 `.env` 和随机独立密钥；不要提交 `.env`。命令发现已有 `.env` 时会拒绝覆盖。
2. 确认 Docker Desktop 至少分配 16 GiB 内存和 8 CPU。
3. 运行 `npm run env:ensure-vector` 补齐独立的 MLX 本机 token，再运行 `npm run mlx:install-service`。`launchd` 会在登录后启动 Qwen3-VL Embedding 宿主服务并在崩溃后恢复。
4. 用带认证的 `http://127.0.0.1:11435/health/ready` 检查固定模型 revision、1024 维和 `metal: true`。宿主服务虽为 Docker Desktop 绑定 `0.0.0.0`，但只接受独立随机 bearer token、受限字节和固定输入类型；不接受 URL 或文件路径。
5. 运行 `npm run deploy:mac:check` 检查实际部署配置，再运行 `npm run deploy:mac`。该入口会根据 `.env` 自动决定是否叠加 LAN Compose 文件；先构建镜像，再停止 gateway／API／worker，执行迁移后启动并验证 API、网页及 worker 心跳。迁移失败保持写入服务停止，修复后重试，不自动回退数据库。
6. 默认只有 `127.0.0.1:8180` 暴露到宿主机。可信局域网访问可按下节绑定单个内网 IP；PostgreSQL、MinIO、API 和 web 不应有宿主端口。
7. 用一次性环境变量在 API 容器内创建首个管理员：

   ```sh
   docker compose --env-file .env -f deploy/mac/docker-compose.yml exec \
     -e BOOTSTRAP_ADMIN_EMAIL=你的邮箱 \
     -e BOOTSTRAP_ADMIN_PASSWORD=至少十二位的密码 \
     api node apps/api/dist/bootstrap-admin.js
   ```

8. 打开 `http://localhost:8180` 登录。

自动名词标签生成已于 2026-10-24 退役，当前不再需要 Ollama 或 `OLLAMA_URL`；历史标签
仅作只读保留。向量能力继续由 MLX sidecar 提供，配置见[环境模型](environment-model.md)。

也可以先运行 `npm run bootstrap-credentials:create` 生成本机私有的 `.local/bootstrap.env`。首次登录并修改密码后应删除该文件。

## 局域网 HTTP

需要让另一台可信局域网电脑直接访问时，先为服务器设置固定 DHCP 租约，然后把 `.env` 中的
gateway 绑定地址改为该内网 IP，例如：

```dotenv
SEKEREAGLE_GATEWAY_LAN_ADDRESS=192.168.1.10
```

先确认预检识别为 `local + LAN`，再通过唯一部署入口更新并自动验证：

```sh
npm run deploy:mac:check
npm run deploy:mac
```

不要直接执行只带 `docker-compose.yml` 的 `docker compose up` 来更新这台 LAN 部署。基础文件有意只发布
`127.0.0.1:8180`；漏掉叠加文件会造成“Mac 本机正常、其他电脑无法访问”。标准入口会在
`SEKEREAGLE_GATEWAY_LAN_ADDRESS` 非空时自动加入 `docker-compose.lan.yml`，拒绝非私网地址或
不属于当前 Mac 的旧地址，并在结束前同时检查 `127.0.0.1:8180`、LAN IP 端口和健康接口。

### 日常代码更新与 Docker 发布

代码推送到 Git 仓库不会自动更新本机容器。拉取或完成代码变更后，统一执行：

```sh
git status --short
npm run deploy:mac:check
npm run deploy:mac
```

成功标准是命令最后输出 `Deployment verified`，并且其中同时列出 loopback 与配置的 LAN 健康地址。
若预检显示 `local only`，但这台服务应供局域网使用，应先修正 `.env`，不要继续发布。脚本不会输出
`.env` 中的密码或令牌。发布失败时保留原始报错进行诊断，不要改 Clash、TUN、路由器或防火墙，
除非已经证明 gateway 的两个绑定与本机/LAN 健康检查均正常。

LAN 地址只控制 gateway 的宿主机绑定，不再同时充当 API 白名单。网页登录和所有受 CSRF
来源保护的写操作会动态要求浏览器来源与当前私网 gateway 的协议、主机和端口完全一致；
更换私网 IP 后只需更新绑定并重建入口，无需登记登录来源。其他私网主机、协议或端口不匹配的
请求仍会 fail closed，公网来源继续要求显式配置。网页拖拽上传的预签名对象请求也会经由当前
内网 gateway，而不会访问客户端电脑自身的 `localhost`。Chrome 采集扩展选择“仅使用内网”，
内网地址填写 `http://192.168.1.10:8180`，并勾选
“允许内网 HTTP”。不要使用 `0.0.0.0`；通过 macOS 防火墙只允许可信设备访问 8180。
局域网 HTTP 会明文传输登录信息、PAT 和图片，不适合不可信 Wi-Fi；这种环境应使用 HTTPS。
浏览器不会向局域网 HTTP 页面开放脚本图片剪贴板；此时网页端的“打开可复制预览”会展示真实
PREVIEW 图片，可继续使用浏览器原生右键“复制图片”。HTTPS、localhost 和桌面端仍使用一键复制。

## 公网来源

公网入口应优先使用 HTTPS，并把精确 origin（包含非标准端口）写入
`SEKEREAGLE_PUBLIC_ORIGIN`。只有在公网 HTTPS 暂时无法部署且明确接受登录信息、Cookie 与图片
明文传输风险时，才能额外开启危险兼容开关：

```dotenv
SEKEREAGLE_PUBLIC_ORIGIN=http://yuntai.design:8180
SEKEREAGLE_ALLOW_INSECURE_PUBLIC_HTTP=true
```

该开关只允许配置的精确 origin，不接受通配符、路径、URL 凭据或隐式来源推断；默认值为
`false`。修改后必须重建 API。长期运行应在非标准端口上部署 HTTPS（证书可通过 DNS-01
签发），随后把公网 origin 改为 `https://...:端口` 并关闭危险开关。

从早期用户名版本升级时，数据库中唯一的旧管理员可以直接在新登录页输入希望绑定的邮箱和原密码。只有原密码验证成功后才会写入邮箱，并同时吊销旧 refresh token 与 PAT；普通用户和多个旧管理员不会自动绑定。

## 安全检查

- 数据库 migration 前必须经过 `npm run db:guard`。
- 任何目标包含 `192.168.31.89`、数据库名包含 `sekerchat` 或 bucket 不以 `sekereagle-` 开头时，程序会拒绝启动。
- 不要把本仓库 `.env` 指向 SekerChat 或群晖。
- 本轮不包含旧数据清理或用户备份导入。

## AI 标签任务清理与完成证据

AI 标签是否已完成，以同一 owner、素材、素材版本和处理器版本的成功分析记录为准；
`EagleMediaJob` 只是可清理的调度记录。`SUCCEEDED` 和由成功结果转来的
`SUPERSEDED` 都表示该版本曾完成分析。模型或提示词改变且需要重新分析时，必须升级
`EAGLE_AI_TAG_PROCESSOR_VERSION`，不能只替换模型环境变量。

首次发布完成证据迁移时，先停止 worker，再按标准入口执行部署。迁移会给已有 v2 分析记录
补处理器版本，并把有成功分析证据的待处理 AI 标签任务标为完成；正在处理的任务由新 worker
在读取图片前检查并收敛。部署后确认 AI 标签 pending 数量下降，且后续维护清理已完成任务时
没有重新产生同版本的待处理任务。不要按创建时间批量删除队列。

## 停止

`docker compose --env-file .env -f deploy/mac/docker-compose.yml down` 只停止容器，不删除 volume。不要加 `-v`，除非明确决定删除新 SekerGallery 数据。

## 退役照片图库数据

产品已只有素材库；照片图库的代码已删除，其数据成为不可见的闲置数据，由专门工具清理。
**清理从未在生产执行过；在生产运行必须先获得 owner 的单独确认，并当场做一份新的数据库
dump 加对象备份。**

迁移行为（`apps/api/prisma/migrations/20261211200000_retire_photo_library`，随正常部署执行）：

- 立即删除共享资产表上的两个照片触发器、两个只服务照片库的部分索引和
  `invalidate_photo_location_revision()` 函数——否则照片专属表一旦消失，每次资源写入都会失败。
- 同时重写共享表上的变更通知函数 `notify_sekereagle_workspace_changes()`，去掉其中对照片人脸、
  分组成员表的关联。这个函数被每张共享表的写入触发器调用，不改的话照片表一删，素材库的
  任何写入都会报错。
- 17 张照片专属表及其函数只在**全部为空**时才 DROP；全新安装结束时没有任何照片专属对象，
  升级上来的库若还有照片行，这些表原样保留，等清理工具跑完。
- 清理之前，照片数据不可见但仍在库里，占存储空间。

清理工具 `scripts/cleanup/remove-photo-data.mjs`（`npm run cleanup:photo-data`）：

1. **默认干跑**：只读并打印清单（照片资产数、待 worker 删除的对象数、遗留「发送到」计划、
   各表行数、登记在素材模式下的传输记录行数），不修改任何数据。先在目标库跑一次干跑，记下
   输出的照片资产数 N。
2. **备份前提**：当前生产没有自动备份在跑。应用前必须**当场手动**完成数据库 dump 与对象
   存储（含 MinIO 卷）备份，并把存放位置记入 `SEKEREAGLE_BACKUP_REFERENCE`——工具会拒绝在
   没有该变量的情况下应用。目标库先通过与 `npm run db:guard` 相同的安全规则检查。
3. **应用**（需同时满足三个条件）：

   ```sh
   SEKEREAGLE_REMOVE_PHOTO_DATA=DELETE-PHOTO-LIBRARY \
   SEKEREAGLE_BACKUP_REFERENCE=<数据库dump与对象备份的存放位置> \
   npm run cleanup:photo-data -- --apply --expect-assets <干跑输出的N>
   ```

   `--expect-assets` 与干跑数不符时工具直接拒绝执行。照片资产走正常回收路径：先入回收站、
   按清空回收站的语句排期，由运行中的 worker 用其对象删除回执和重试删除对象；工具自己从不
   访问对象存储。遗留「发送到」计划会先把未完成的临时副本登记为对象删除回执。
   **必须先部署本版本的 worker**：它对已退役的照片模式只领取清除任务并处理删除回执，其它
   照片任务一律不领；旧版 worker 连清除任务也不领，排空永远不会发生。现网 `nas-media` 的
   任务白名单里本来就有清除，不需要改环境变量。

4. **分两次跑**（现网照片资产约 58,909 份，worker 清空对象需要很长时间）：
   先按上面命令**不带 `--wait`** 运行——它只完成入回收站、排期和登记就停止并提示剩余数量；
   之后随时重跑一次干跑查看剩余的照片资产数（照片模式的清理任务不出现在任务中心），
   排空后再带 `--apply --wait --timeout-minutes <足够大的分钟数>`
   重跑一次完成剩余行删除与表删除。也可以中途随时重跑同一条命令，每一步都检查当前状态、
   可续做、可安全重复。
5. **结束状态**：工具最后核验不再有任何照片行、表、触发器、函数或索引，并打印清单；
   有残留会报错而不是静默通过。集成测试 `npm run test:cleanup-tool` 覆盖迁移的空库／非空库
   两种行为与工具的干跑、确认、续做语义；清除任务用 worker 自己的发现与领取代码跑通，并
   断言照片模式的其它任务、标签构建和智能文件夹构建不会被选取。
6. **素材数据不动**：唯一的例外是已删除的「发送到」功能留下的传输记录
   （`EagleLibraryTransfer`、`EagleAssetTransferFacts`）——「发送到素材」曾把副本的记录登记在
   素材模式下，它们是照片来源的快照，不是素材条目自身的数据，会随照片库一并删除，干跑会
   单独列出这类行数。其余照片专属表受数据库约束只能存照片行；万一出现素材行，工具会列出
   该表并拒绝执行，不会删除任何素材数据。

## 图片向量与人工标签建议

- 图片向量运行状态和队列控制位于“待处理 → 处理任务”；参与推荐标签及向量中心配置位于“设置 → 人工标签推荐”；建议审核和遗漏分类分别位于“待处理 → 推荐审核 / 待分类”。标签默认全部关闭；只有用户显式开启并点击“生成中心”后才参与人工标签建议。
- “扫描缺失向量”针对当前账号／模式执行集合式对账：补建缺失任务、重排已完成但无当前空间有效向量的任务，复用仍有效的结果；该入口没有 500 张分页上限，不要与“补齐任务”的单轮 500 个预算混淆。请求返回不代表推理完成，进度仍在处理队列查看。
- 处理时段、暂停和恢复继续使用素材处理的系统级队列设置。新导入的交互式预览优先于向量历史回填。
- 标签中心刷新采用旁路代际。构建失败时继续使用旧中心；关闭标签会使其未审核建议失效，但不会删除中心、人工标签或审核历史。
- 当前宿主日志在 `.runtime/mlx-embedding.log` 和 `.runtime/mlx-embedding.error.log`；不得记录 bearer token、图片内容或向量。

常用诊断：

```sh
launchctl print gui/$(id -u)/com.sekereagle.mlx-embedding
docker compose --env-file .env -f deploy/mac/docker-compose.yml ps
curl -fsS http://127.0.0.1:8180/api/health/ready
```

模型升级不得覆盖 current 空间。旁路回填、黄金集评估与原子切换是后续迁移方案，当前没有可直接执行的空间升级命令；仅改 revision／space id 环境变量会明确拒绝不兼容空间，不会自动回填。正式模型迁移需单独设计和验证。PostgreSQL 备份必须包含 `vector` extension、embedding、prototype、member distance、suggestion 与 provenance 表；恢复后先部署 migration，再恢复数据并重建 HNSW 索引。

## 应用存储身份与上传清理

正常 `npm run deploy:mac` 会在构建前检查 `.env` 的 S3 应用凭据：旧的缺失值、占位值或与 root 相同的值，会原子替换为独立随机凭据；已有有效应用凭据和 MinIO root 凭据保持不变。只读 `deploy:mac:check` 不改配置。MinIO init 创建私有 `sekereagle-assets`，应用策略只授权该 bucket 的对象与 multipart 操作，API／worker 不再获得 root 权限。不要绕过部署入口直接用旧的占位凭据启动新 Compose。

应用将 24 小时未完成的上传标为过期并重试清理；最终失败对象清理成功后会话转为 ABORTED，保留失败原因。MinIO 自身的 stale multipart 清扫显式设置为 24 小时过期、1 小时周期，不对已完成原图设置自动过期。独立验证命令见架构核验记录；不要用现用 bucket 做破坏性权限测试。

MLX 启动脚本只把模型配置和 token 的字面值交给宿主进程，不执行 `.env` 中的 shell 内容。也可以提供权限为 `0600`、非符号链接的独立 `MLX_EMBEDDING_TOKEN_FILE`。更换模型／revision 不能复用旧空间 ID；本轮只提供不兼容时的明确拒绝，不会自动重跑图库或切换空间。
