<p align="center">
  <img src="apps/web/src/assets/seker-gallery-logo.svg" width="80" alt="SekerGallery" />
</p>

<h1 align="center">SekerGallery</h1>

自托管的素材管理工具，照片、设计参考、RAW 与视频统一导入托管。支持 **Qwen3-VL-Embedding-2B 图片内容检索**、辅助归类和图片编辑，通过网页浏览器使用。

[本地与 Cloudflare 部署指南](docs/operations-runbook.md) · [Eagle 迁移](apps/eagle-migrator/README.md)

![素材库：风景、建筑、人像、产品与静物参考](docs/screenshots/showcase-library.jpg)

## 图片内容检索

使用 **Qwen3-VL-Embedding-2B** 生成图片与文本向量，直接按图片内容搜索，无需提前打标签。

输入“海边的建筑”等描述，即可检索相关图片；也可结合标签、颜色、格式等条件缩小范围。

![输入“海边的建筑”，通过本地 2B 向量检索图片内容](docs/screenshots/showcase-search.jpg)

## 本地 AI 整理

- **自动标签**：通过 Ollama 运行 Qwen3-VL 8B Instruct，识别图片内容并生成标签。
- **归类建议**：根据已添加人工标签的图片计算标签中心，为其他图片推荐分类。
- **批量审核**：集中确认、调整或拒绝建议，人工标签由用户决定。

![基于真实图片向量与人工标签中心生成的归类建议](docs/screenshots/showcase-suggestions.jpg)

模型在本地或独立 GPU 宿主运行（可选，支持 CUDA 向量服务），图片无需上传云端。AI 功能默认关闭，需单独配置；普通上传与浏览无需模型。

## 图片编辑

- **基础调整**：曝光、对比度、高光、阴影、色温、饱和度等。
- **精细调色**：HSL 八色混合器、主曲线与 RGB 曲线、阴影／中间调／高光色彩分级。
- **细节处理**：去雾、明度与色彩降噪、锐化、颗粒和晕影。
- **构图与滤镜**：自由或固定比例裁切、旋转、镜像，支持导入 CUBE／PNG LUT。
- **摄影水印**：多种边框与信息排版，可编辑机型、拍摄参数和署名文字。

支持撤销、重做、原图对比、草稿自动保存与批量套用编辑参数。保存创建独立 PNG 副本，保留原图；RAW 可编辑服务端生成的显影副本。

![图片编辑：实际调色预览与 HSL 八色混合器](docs/screenshots/showcase-editor-hsl.jpg)

![摄影水印：边框、摄影信息与成片预览](docs/screenshots/showcase-editor-watermark.jpg)

## 素材管理

- 标签分组、颜色、评分与组合筛选。
- 智能文件夹按规则自动收录素材。
- 批量编辑、回收站恢复与私密内容隐藏。
- 图片、相机 RAW 与视频导入和预览；超大图按区域加载。

![素材详情：标签、评分、来源与图片属性](docs/screenshots/showcase-details.jpg)

## 收集与迁移

- **拖拽上传**：批量导入、分片上传和文件去重。
- **网页采集**：Chrome 扩展采集原图，保留页面来源与描述。
- **Eagle 迁移**：支持迁移预检、断点恢复和结果核验。

## 私有部署与 Cloudflare 接入

- 原文件与元数据保存在自己的服务器，默认无遥测。
- 支持通用 Docker Compose 本地部署（Linux / macOS，x64 与 arm64）以及通过 Cloudflare Tunnel 安全暴露到公网 HTTPS，无需开放入站端口。
- 通过网页浏览器访问同一图库，兼容桌面与手机浏览器。
- 私密内容默认从日常浏览和搜索中隐藏，手动开启后查看。

## 开始使用

先通过 Docker Compose 本地启动，或叠加 Cloudflare Tunnel 接入公网域名，再通过浏览器访问。

- [本地与 Cloudflare 部署指南](docs/operations-runbook.md)
- [Chrome 采集插件](plugins/browser-capture/README.md)
- [Eagle 图库迁移](apps/eagle-migrator/README.md)
- [支持格式](docs/camera-media.md) · [隐私说明](PRIVACY.md) · [安全策略](SECURITY.md) · [贡献指南](CONTRIBUTING.md)

项目处于早期版本，升级前请备份数据库与原文件。截图使用公开授权照片；日期、位置与相机信息为演示数据，[图片来源与截图说明](docs/screenshots/README.md)。

## 许可证

代码采用 [Apache-2.0](LICENSE)。第三方组件与模型说明见 [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES.md)。截图中的照片遵循各自原始许可。

独立社区项目，不是 Eagle 官方产品。
