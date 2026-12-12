# 项目待办清单

> 状态：现行 | 核验日期：2026-12-12 | 对应提交：`refactor/material-only-library`（删除照片模块的改造，尚未推送）

本清单记录跨功能的安全与工程待办，另见 [安全加固待办](security-hardening-todo.md)。原「照片智能整理」「照片隐私」两节随照片图库退役：相关计划与验收记录已移入 [docs/history/plans/](history/plans/)（`photo-agent-plan.md`、`photo-agent.md`、`photo-management-plan.md`、`photo-management-acceptance.md`），不再作为当前功能推进。现行整理审批框架的设计见 [library-agent](library-agent.md)。

## 通用安全与工程待办

- [ ] 选定并连接实际使用的 Agent 客户端和模型，验证真实图片推理；当前仅完成工具链路测试（框架见 [library-agent](library-agent.md)，需先有功能注册请求类型）。
- [ ] 专用 HEIF 工具齐备的隔离镜像真文件上传验收、上游桌面打包链中危升级。

2026-10-20 本地加固（已完成项保留为记录，执行范围以用户当前授权为准）：

- [x] 修复新密码 UTF-8 超过 72 字节时 bcrypt 静默截断；保留旧长密码登录入口，允许用户换成安全长度的新密码。
- [x] refresh 记录绑定创建时的 authVersion；改密与登录／刷新交错时旧凭据不能续期。新增 migration 仅供后续部署，本轮只在临时库验证；首次应用将撤销全部历史 refresh 会话，要求重新登录。
- [x] JWT 固定 HS256 验证，保留现有令牌用途校验。
- [x] 媒体进程环境白名单；HEIF 缺少专用工具时拒绝无检查回退。
- [x] 媒体使用经检查的数据库 MIME；危险类型附件下载、nosniff，保留 MP4 播放。
- [x] API 元数据响应（含失败）默认 no-store，媒体显式覆盖缓存策略；API、gateway、web 基础安全头与 web CSP Report-Only。
- [x] MCP 支持读取当前用户持有的 0600 PAT 文件，拒绝符号链接和共享权限，客户端 JSON 不再放令牌。
- [x] 定向升级 Nest／sharp／Electron／解析依赖及 Vitest／覆盖率工具，统一依赖树；production 与全量高危 CI 门禁。
- [x] DeepSeek Harness 本轮只读 review，独立复核并修复排序／轮询、死会话、审计遗漏、媒体策略与缓存覆盖；隔离回归与恢复验证通过。

保留待决策或需后续环境授权：真实样本／Agent 模型接入、人物跨模型迁移（已随照片图库退役，如未来重建需重新评审）、跨客户端即时撤回缓存、PAT 从永久改成有期限与轮换策略、管理员 MFA 恢复策略、独立密钥与旧令牌迁移、备份加密密钥与恢复兼容策略。公网入口、防火墙、密钥轮换、现用容器收权、签名公证及部署不在本地测试授权内。
