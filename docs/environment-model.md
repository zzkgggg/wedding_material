# Environment Model

## Local development

- 本机代码可以裸跑（`apps/api` + `apps/web` + `apps/worker`）。
- PostgreSQL 与 MinIO 使用 SekerGallery 自己的 Docker Compose（`deploy/docker-compose.yml`）。
- 开发数据库固定为 `sekereagle`，测试数据库固定为 `sekereagle_test`。
- 所有数据脚本必须先通过 `scripts/assert-safe-target.mjs`。

## Container runtime（本地与 Cloudflare）

- 目标架构：通用多架构（Linux x64 / arm64、macOS、Windows WSL2），Compose 不写死单一 CPU 架构。
- 本地默认模式：gateway 绑定 `127.0.0.1:8180`；可信局域网访问可通过 `deploy/docker-compose.lan.yml` 叠加单个固定 RFC1918 内网 IP，禁止 `0.0.0.0` 泛化暴露。
- Cloudflare Tunnel 模式：通过 `deploy/docker-compose.cloudflare.yml` 启动 `cloudflared`，公网流量经 Cloudflare HTTPS 终止后直连内部 `gateway:8080`，宿主机无需暴露任何公网端口。
- API、PostgreSQL、MinIO 仅位于 compose 内部网络。
- compose project name：`sekereagle`。

## Forbidden targets

- SekerChat PostgreSQL 或 MinIO。
- `192.168.31.89`。
- 数据库名包含 `sekerchat`。
- 不以 `sekereagle-` 开头的 bucket。
