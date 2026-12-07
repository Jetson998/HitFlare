<p align="center">
  <img src="web/public/brand/hitflare-icon-v2.png" width="96" alt="HitFlare 光引 logo">
</p>

<h1 align="center">光引 · HitFlare</h1>

<p align="center">
  <a href="https://github.com/Jetson998/HitFlare/tags"><img src="https://img.shields.io/github/v/tag/Jetson998/HitFlare?style=flat-square&label=version" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-f97316?style=flat-square" alt="License"></a>
</p>

<p align="center">
  <a href="docs/content/docs/overview/quick-start.mdx">快速开始</a> · <a href="docs/content/docs/overview/features.mdx">功能介绍</a> · <a href="docs/content/docs/overview/docker.mdx">Docker 部署</a> · <a href="SECURITY.md">漏洞提交</a>
</p>

光引（HitFlare）是面向图片创作的工作台。它把图片生成、图生图、场景模板、创作灵感、画布编排、对话助手和素材沉淀放在同一个界面里。

> 热流即引，创作即闪耀。
> Guided by Flare, Created to Shine.

> [!CAUTION]
> 项目目前处于开发阶段，不保证历史数据兼容。本地存储格式可能直接调整。

## 核心功能

- 图片创作：文生图、图生图、参考图编辑和生成记录。
- 创作 Agent：按账号保存会话、方案和参考素材。
- 爆款复刻：上传参考图，整理可复用的画面提示词。
- 内容库与创作灵感：保存素材，并按场景模板组织提示词。
- 账号与配置：管理员创建用户；每位用户使用自己的 OpenAI 兼容渠道。

完整功能说明见 [功能介绍](docs/content/docs/overview/features.mdx)。

## 快速开始

HitFlare 使用独立账号登录，暂不开放注册，由管理员在站内创建用户。账号与登录时间保存在服务端 SQLite；AI API Key、Base URL、画布、素材和生成记录仍保存在各用户自己的浏览器本地。

### 本地开发

```bash
HITFLARE_ADMIN_EMAIL=admin@example.com \
HITFLARE_ADMIN_USERNAME=管理员 \
HITFLARE_ADMIN_PASSWORD='替换为首次管理员密码' \
PORT=3002 node server/index.mjs
```

另开终端启动前端：

```bash
cd web
npm install --legacy-peer-deps
npm run dev
```

### 本地整合服务

前端构建完成后，使用项目内的 Node 服务同时提供静态页面和模板 API：

```bash
cd web
npm install --legacy-peer-deps
cd ..
cd web && npm run typecheck && npm run build
cd ..
scripts/ops/local-app.sh start
scripts/ops/local-app.sh status
```

访问 [http://localhost:3000](http://localhost:3000) 并使用首次管理员邮箱登录。管理员环境变量只在数据库中还没有管理员时用于初始化；账号数据库默认保存在 `data/hitflare.sqlite`。日志和 PID 保存在 `.local/`，可用 `scripts/ops/local-app.sh stop` 停止本项目自己启动的服务。

### Docker 运行

```bash
git clone git@github.com:Jetson998/HitFlare.git
cd HitFlare
cp .env.example .env
# 编辑 .env，填写 HITFLARE_ADMIN_EMAIL 和 HITFLARE_ADMIN_PASSWORD
docker compose up -d --build
```

运行后默认端口 3000，可访问 `http://localhost:3000`。Docker 会把账号数据库保存在 `hitflare-data` 数据卷中。

管理员登录后可从主菜单最后一项「用户管理」创建受邀用户、编辑信息和角色、重置密码以及禁用或启用账号。每位用户使用唯一邮箱登录，登录后进入「配置」，填入自己的 OpenAI 兼容 `Base URL` 和 `API Key`。

如果默认的 OpenAI 接口调用方式与你的 API 不同，可自定义生图或视频脚本调用。

## 开源协议

本项目使用 [MIT License](LICENSE)。
