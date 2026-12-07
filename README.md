<p align="center">
  <img src="web/public/brand/hitflare-icon-v2.png" width="96" alt="HitFlare 光引 logo">
</p>

<h1 align="center">光引 · HitFlare</h1>

<p align="center">
  <a href="https://github.com/Jetson998/HitFlare/tags"><img src="https://img.shields.io/github/v/tag/Jetson998/HitFlare?style=flat-square&label=version" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-f97316?style=flat-square" alt="License"></a>
</p>

<p align="center">
  <a href="#价值定位">价值定位</a> · <a href="#功能介绍">功能介绍</a> · <a href="#未来规划">未来规划</a> · <a href="#快速开始">快速开始</a>
</p>

光引（HitFlare）是独立账号的图片创作工作台。

HitFlare is a self-hosted AI image workspace.
It uses your own OpenAI-compatible API for text-to-image and image editing.
A reference image can be reversed into a reusable prompt.
A creative agent stays next to the work.

> 热流即引，创作即闪耀。
> Guided by Flare, Created to Shine.

## 价值定位

光引负责创作流程，不替代模型平台。用户使用自己的 OpenAI 兼容渠道和 API Key；模型费用发生在用户自己的供应商，不在光引里充值或扣费。

同一个部署里，每个人登录后使用自己的生成记录、素材和会话。管理员创建账号、调整角色和查看调用元数据，不把后台做成阅读用户作品的入口。

> [!CAUTION]
> 项目仍在开发，不保证历史数据兼容。本地存储格式可能直接调整。

## 功能介绍

- 图片创作：文生图、参考图编辑，可设置质量、尺寸、张数和输出格式。Image 2.6 还可输出 GIF。生成记录按账号保存，刷新后可以继续查看。
- 创作 Agent：用对话整理创作方案和参考图。确认后把提示词和参考图带入图片创作，不自动生图。
- 爆款复刻：上传一张参考图，拆出画面事实并整理可复制的提示词。任务保存在服务器，离开页面后可从记录恢复。
- 内容库：保存上传素材和生成结果，创作时可以直接选用。
- 创作灵感：按场景查看提示词示例。只展示封面已准备好的条目。
- 视频创作和无限画布：放在实验入口。无限画布目前只对管理员开放。
- 账号与配置：不开放公开注册。管理员创建用户；每位用户配置自己的渠道、模型和偏好。

## 未来规划

这些还没有作为完成功能交付：

- 爆款复刻继续扩展到视频、可复用风格模板、创意延展和生成结果对比。
- 画布、视频、Gemini 和自定义脚本改为服务器执行，刷新后不再中断。
- 生成和反推任务支持多实例队列，重启后不重复发起已计费的调用。
- 场景模板增加管理维护；旧浏览器数据提供明确的导入方式。
- 本地 Agent 更新 Claude 适配，并支持安装 Skill。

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
