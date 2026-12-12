# HitFlare Documentation Index

## Overview

- [Quick Start](/docs/overview/quick-start)
- [Features](/docs/overview/features)
- [Deploy on Render](/docs/overview/render)
- [Docker Deployment](/docs/overview/docker)
- [Third-party Prompt Sources](/docs/overview/third-party-prompt-repositories)

## Canvas Guide

- [Canvas Node Guide](/docs/canvas/canvas-node-manual)
- [Canvas Shortcuts](/docs/canvas/canvas-shortcuts)

## Development and Data

- [HitFlare 本地体验服务拉起手册](hitflare/LOCAL_SERVICE_RUNBOOK.md)
- [HitFlare v0.18.17 发布说明](hitflare/RELEASE_v0.18.17.md)
- [HitFlare v0.18.15 发布说明](hitflare/RELEASE_v0.18.15.md)

- [HitFlare 服务化方案复审（基于 v0.18.3 线上代码）](hitflare/SERVICEIZATION_CURRENT_RELEASE_REVIEW.md)
- [HitFlare 服务化阶段成果与验收记录](hitflare/SERVICEIZATION_STAGE_HISTORY.md)
- [HitFlare 服务化分阶段开发与本地化测试计划](hitflare/SERVICEIZATION_PHASED_DEVELOPMENT_LOCAL_TEST_PLAN.md)
- [HitFlare P1 基础底座交付与人工验收](hitflare/SERVICEIZATION_P1_ACCEPTANCE.md)
- [HitFlare P2 配置与数据交付及人工验收](hitflare/SERVICEIZATION_P2_ACCEPTANCE.md)
- [HitFlare P3 生成与调用交付及人工验收](hitflare/SERVICEIZATION_P3_ACCEPTANCE.md)
- [HitFlare P4 画布与引用交付及人工验收](hitflare/SERVICEIZATION_P4_ACCEPTANCE.md)
- [HitFlare P5 管理、恢复与总回归交付及人工验收](hitflare/SERVICEIZATION_P5_ACCEPTANCE.md)
- [HitFlare P6 联调收尾与集中验收准备](hitflare/SERVICEIZATION_P6_ACCEPTANCE.md)
- [HitFlare 服务化开发排期与权限、用户体系对接方案](hitflare/SERVICE_COLLABORATION_PERMISSION_INTEGRATION_PLAN.md)
- [HitFlare 服务化与权限体系验收测试用例](hitflare/SERVICE_AND_PERMISSION_ACCEPTANCE_TEST_CASES.md)
- [HitFlare 后端需求清单：权限依赖与用户数据服务端化](hitflare/BACKEND_ASSET_CANVAS_SERVICE_REQUIREMENTS.md)
- [HitFlare UI 统一方案 V2](hitflare/UI_IMPLEMENTATION_PLAN_V2.md)
- [Grok Bot Mac 版体验调研](hitflare/GROK_BOT_MAC_UX_RESEARCH.md)
- [HitFlare 前端界面规范 V3](hitflare/UI_DESIGN_SPEC_V3.md)
- [HitFlare 界面交付 V3](hitflare/UI_DESIGN_DELIVERY_V3.md)
- [HitFlare V3 视觉复审与通透材质样稿](hitflare/UI_VISUAL_REVIEW_V3.md)
- [HitFlare V3 样稿与现网核对](hitflare/UI_LIVE_DESIGN_AUDIT_V3.md)
- [HitFlare 界面任务分工](hitflare/UI_TASK_SPLIT.md)
- [图片创作、Agent 创作与反推提示词加载优化方案（v0.18.15，待上线验收）](hitflare/HISTORY_AND_IMAGE_LOADING_OPTIMIZATION_PLAN.md)
- [创作灵感与内容库加载优化方案（v0.18.15，待上线验收）](hitflare/INSPIRATION_AND_ASSET_LOADING_OPTIMIZATION_PLAN.md)
- [加载优化验收用例与开发就绪评估（v0.18.15，待上线验收）](hitflare/LOADING_OPTIMIZATION_ACCEPTANCE_TEST_CASES.md)
- [加载优化决策定稿（规则已实现，v0.18.15 待上线验收）](hitflare/LOADING_OPTIMIZATION_DECISIONS.md)
- [HitFlare 窄屏适配需求](hitflare/NARROW_SCREEN_IMPLEMENTATION_PLAN.md)
- [HitFlare 多租户多用户、数据隔离与权限方案](hitflare/MULTI_TENANT_USER_DATA_ISOLATION_PLAN.md)
- [HitFlare 反推提示词功能方案](hitflare/REVERSE_PROMPT_FEATURE_PLAN.md)
- [HitFlare 商品笔记产品与技术方案](hitflare/PRODUCT_NOTE_PLAN.md)
- [HitFlare Image 2.6 GIF 兼容与参数冲突方案](hitflare/IMAGE_2_6_GIF_COMPATIBILITY_PLAN.md)
- [HitFlare 视觉拆解与反推提示词升级方案（图片优先）](hitflare/VISUAL_ANALYSIS_AND_REVERSE_PROMPT_UPGRADE_PLAN.md)
- [Image visual analysis frontend integration](hitflare/VISUAL_ANALYSIS_FRONTEND_INTEGRATION.md)
- [反推首轮耗时与结构校验修复方案（诊断依据，含流程图）](hitflare/REVERSE_PROMPT_LATENCY_OPTIMIZATION_PLAN.md)
- [反推提示词服务最终评审方案（已实施，供前端对接）](hitflare/REVERSE_PROMPT_FINAL_REVIEW_PLAN.md)
- [反推提示词服务接口与验收交接](hitflare/REVERSE_PROMPT_SERVER_TASKS.md)
- [Local Development](/docs/development/local-development)
- [Canvas Data Structure](/docs/development/canvas-data-structure)
- [How the Local Codex Connection Works](/docs/development/local-codex-canvas)

## Business

- [Open-source License](/docs/business/license)
- [Business Cooperation](/docs/business/business)

## Support and Security

- [Report a Vulnerability](/docs/support/security)
- [Support](/docs/support/sponsor)

## Project Progress

- [Changelog](/docs/progress/changelog)
- [Pending Tests](/docs/progress/pending-test)
- [TODO](/docs/progress/todo)
- [HitFlare 创作 Agent 开发记录](hitflare/CREATIVE_AGENT_DEVELOPMENT.md)

## Notes

- The deployed baseline uses browser-local assets and canvas data. The local P2–P6 candidate stores account data on the server and disables the old browser WebDAV sync; human acceptance is pending.
- The local candidate encrypts API keys on the server. Browser model calls use the owner's authenticated runtime-secret endpoint; Agent and reverse-prompt calls resolve credentials on the server.
