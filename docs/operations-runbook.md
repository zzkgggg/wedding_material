# 部署与运行手册（本地与 Cloudflare）

> 状态：现行 | 核验日期：2026-12-15 | 对应提交：基于 `36458555` 的 STEP 01 变更

婚策工作区依赖新迁移、独立后台容器与 Mac 执行器。启用、端口、凭据和回退见[婚策部署章节](wedding-agent.md#配置与启用)。默认部署不启动婚策执行进程。

本文提供一套统一的跨平台 Docker Compose 部署方案（支持 Linux / macOS 的 x64 与 arm64），既支持本地 / 局域网运行，也支持通过 Cloudflare Tunnel 接入公网 HTTPS。

---

## 一、本地部署（Docker Compose）

### 1. 首次启动

1. 运行 `npm run env:create` 生成权限为 `0600` 的 `.env` 和随机独立密钥；不要提交 `.env`。发现已有 `.env` 时会拒绝覆盖。
2. 确认 Docker 可用内存充足（建议至少 8–16 GiB，处理超大图或视频时建议更高）。
3. 运行预检与部署：

   ```sh
   npm run deploy:check
   npm run deploy
   ```

   `scripts/deploy.mjs` 会先校验配置与磁盘空间，构建 `migrate`、`api`、`operations`、`share-renderer`、`worker`、`web`，启动 `postgres` 与 `minio`，在停止写入进程后执行数据库迁移，随后启动所有服务并验证 `/api/health/ready`。迁移失败时保持写入服务停止，不自动降级数据库。

4. 默认仅将 `127.0.0.1:8180` 暴露到宿主机；PostgreSQL、MinIO、API、web 均只在 Compose 内部网络可达。
5. 创建首个管理员账号：

   ```sh
   docker compose --env-file .env -f deploy/docker-compose.yml exec \
     -e BOOTSTRAP_ADMIN_EMAIL=你的邮箱 \
     -e BOOTSTRAP_ADMIN_PASSWORD=至少六位的密码 \
     api node apps/api/dist/bootstrap-admin.js
   ```

   也可先运行 `npm run bootstrap-credentials:create` 生成私有 `.local/bootstrap.env`，首次登录修改密码后删除。

6. 浏览器访问 `http://localhost:8180` 登录。

### 2. 局域网访问（可选）

如需同一局域网的其他设备直接访问，在 `.env` 中设置本机的私网 IPv4（RFC1918，禁止 `0.0.0.0`）：

```dotenv
SEKEREAGLE_GATEWAY_LAN_ADDRESS=192.168.1.10
```

再执行：

```sh
npm run deploy:check
npm run deploy
```

部署脚本会自动叠加 `deploy/docker-compose.lan.yml`，保留 `127.0.0.1:8180` 并新增该内网地址绑定。

---

## 二、Cloudflare 部署（推荐：Cloudflare Tunnel）

SekerGallery 后端包含 PostgreSQL (`pgvector`)、S3 对象存储（MinIO）与原生 Linux 媒体解码器（Sharp / FFmpeg / ExifTool / libheif / rawpy），因此**推荐通过 Cloudflare Tunnel 将 Docker Compose 栈接入 Cloudflare**。该方式具备以下优势：

- **零入站端口**：不需要公网 IP、不需要路由器端口映射或自签 TLS 证书，由 `cloudflared` 主动出站连接 Cloudflare 边缘网络。
- **自动 HTTPS + 边缘防护**：自动获得 Cloudflare TLS、DDoS 防护、WAF，还可叠加 Cloudflare Access 做二次零信任登录保护。
- **分片上传天然兼容**：网页端上传采用分片协议（单片通常 8–16 MiB），天然低于 Cloudflare 免费/专业版 100 MiB 单请求体上限。

### 配置步骤

1. 在 Cloudflare Zero Trust 控制台创建 Tunnel（**Networks → Tunnels → Create a tunnel → Cloudflared**），获取 Tunnel Token。
2. 在该 Tunnel 的 **Public Hostname** 中添加路由规则：
   - Subdomain / Domain：例如 `gallery.example.com`
   - Service Type：`HTTP`
   - URL：`gateway:8080`
3. 在 `.env` 中填入：

   ```dotenv
   CLOUDFLARE_TUNNEL_TOKEN=你的_tunnel_token
   SEKEREAGLE_PUBLIC_ORIGIN=https://gallery.example.com
   SEKEREAGLE_PUBLIC_HOST=gallery.example.com
   SEKEREAGLE_ALLOW_INSECURE_PUBLIC_HTTP=false
   ```

4. 执行预检与部署：

   ```sh
   npm run deploy:cloudflare:check
   npm run deploy:cloudflare
   ```

   该入口会自动叠加 `deploy/docker-compose.cloudflare.yml` 与 `deploy/gateway/nginx.cloudflare.conf.template`：
   - `api` / `worker` / `migrate` 自动将 `CANONICAL_ORIGIN`、`S3_PUBLIC_ENDPOINT`、`BROWSER_TRUSTED_ORIGINS` 设为你的 `https://` 域名；
   - `gateway` 将 `/sekereagle-assets/` 的回源 `Host` 设为 `${SEKEREAGLE_PUBLIC_HOST}`，确保 MinIO 校验预签名上传 URL 时与公网域名一致；
   - `gateway` 将 `X-Forwarded-Proto` 固定为 `https`，确保 `Secure` Cookie 与来源校验正常工作；
   - `cloudflared` 容器自动拉起并连接 `http://gateway:8080`。

5. 浏览器访问 `https://gallery.example.com` 登录。

### 关于纯 Cloudflare 托管架构的说明

如果未来希望把前端或存储进一步迁往 Cloudflare 托管服务：

- **静态前端（`apps/web`）**：执行 `npm run build --workspace @sekereagle/web` 生成的 `apps/web/dist` 是纯静态 SPA，可用 Cloudflare CLI (`cf`) 部署到 **Workers Static Assets**，通过 Worker 路由或同域反代把 `/api/*`、`/media/*`、`/sekereagle-assets/*` 转发到后端网关。
- **后端与媒体处理（`apps/api`、`apps/worker`）**：由于强依赖 `pgvector` 与原生二进制媒体处理（FFmpeg / libvips / ExifTool / libheif），无法直接运行在纯 V8 Isolate Workers 中；若需完全无自备主机托管，应采用 **Cloudflare Containers** 运行容器镜像，配合外部 PostgreSQL（`pgvector`）与 **Cloudflare R2**（同时按需调整 `packages/config/src/index.ts` 的数据库/对象存储主机白名单）。

---

## 三、日常更新、诊断与停止

```sh
# 本地部署更新
npm run deploy:check && npm run deploy

# Cloudflare Tunnel 部署更新
npm run deploy:cloudflare:check && npm run deploy:cloudflare

# 查看状态与健康检查
docker compose --env-file .env -f deploy/docker-compose.yml ps
curl -fsS http://127.0.0.1:8180/api/health/ready
```

停止服务（默认保留数据库与 MinIO 数据卷；**除非明确清空数据，不要加 `-v`**）：

```sh
# 本地模式
docker compose --env-file .env -f deploy/docker-compose.yml down

# Cloudflare Tunnel 模式
docker compose --env-file .env -f deploy/docker-compose.yml -f deploy/docker-compose.cloudflare.yml down
```

---

## 四、可选：外部图片向量服务

普通浏览、上传、标签、颜色搜索与图片编辑**均不依赖 AI 模型**。如需启用语义检索，可在独立 GPU 主机运行 `services/cuda-embedding`，并在 `.env` 中配置 `MLX_EMBEDDING_URL` 与 `MLX_EMBEDDING_TOKEN`（保持固定模型修订 `9f2f7e710d6d81056aa5c0a4f04764fec6bb7bda` 与 1024 维空间）。

---

## 五、应用存储身份与安全检查

- 数据库 migration 前必须经过 `npm run db:guard`；任何目标包含 `192.168.31.89`、数据库名包含 `sekerchat` 或 bucket 不以 `sekereagle-` 开头时程序会 fail closed。
- `npm run deploy` / `npm run deploy:cloudflare` 会在构建前检查 `.env` 的 S3 应用凭据，将缺失值、占位值或与 root 相同的值自动替换为独立随机凭据；只读 `*:check` 不会修改配置。
- `deploy/minio/minio-init.sh` 创建私有 bucket `sekereagle-assets`，仅授予最小对象与 multipart 权限。

---

## 六、退役照片图库数据（仅旧双模式库升级用）

全新安装不会产生任何照片模式数据。仅从早期双模式库升级时，才需要使用 `scripts/cleanup/remove-photo-data.mjs`（`npm run cleanup:photo-data`）：

1. 先默认干跑盘点遗留照片资产数量 N。
2. 确认已完成数据库 dump 与对象备份，将路径写入 `SEKEREAGLE_BACKUP_REFERENCE`。
3. 显式确认执行：

   ```sh
   SEKEREAGLE_REMOVE_PHOTO_DATA=DELETE-PHOTO-LIBRARY \
   SEKEREAGLE_BACKUP_REFERENCE=<备份存放位置> \
   npm run cleanup:photo-data -- --apply --expect-assets <N>
   ```
