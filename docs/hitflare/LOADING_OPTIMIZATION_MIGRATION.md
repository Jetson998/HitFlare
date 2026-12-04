# 加载优化迁移与恢复步骤

状态：当前库已在重启时迁移。工作区是版本 5，反推是版本 3。隔离副本演练不写入当前账号库。下面保留迁移前的步骤记录。

## 1. 迁移前记录

记录程序版本、各库 `user_version`、表行数和媒体引用。不能只复制正在写入的 SQLite 主文件。使用 SQLite backup API 做一致副本。

| 库 | 当前预期版本 | 本批变化 |
| --- | --- | --- |
| `hitflare.sqlite` | 1 | 无结构变化 |
| `hitflare-workspace.sqlite` | 4，重启后 5 | 新增 `inspiration_covers`；`inspiration_items` 增加 `preview`、`tags_json`、`description`、`template_id`、`item_created_at` |
| `hitflare-generations.sqlite` | 3 | 列表字段已在既有迁移中回填 |
| `hitflare-agent.sqlite` | 3 | 轮次和条目表已在既有迁移中建立 |
| `hitflare-reverse-prompt.sqlite` | 2，重启后 3 | 增加 `list_text`，从已有提示词回填最多 80 字；列表只读这一列 |
| `hitflare-canvases.sqlite` | 1 | 无本批结构变化 |

活动生成和反推任务在服务启动时标为中断，不自动重发。迁移窗口内不要同时跑第二份写入进程。

## 2. 启动迁移

重启服务时，`server/workspace-store.mjs` 对版本低于 5 的工作区库：

1. 用 backup API 把当前库写到 `data/schema-backups/hitflare-workspace.sqlite-v<当前>-to-v5`。备份已存在且校验失败时拒绝启动，不覆盖原库。
2. 在同一事务中创建 `inspiration_covers`，补列表摘要列，并从 `payload_json` 回填摘要。正文仍留在 `payload_json`。
3. 校验通过后把 `user_version` 设为 5。

列表查询只读摘要列和封面状态，不读取 `payload_json`。详情仍按来源和条目读取完整正文。

反推库版本低于 3 时，先备份到 `data/schema-backups/hitflare-reverse-prompt.sqlite-v2-to-v3`，再增加 `list_text` 并回填。列表查询只读这一列，不读取 `prompt_json`。详情仍读取完整提示词。

数据备份校验改为 Agent 版本 3、反推版本 3、生成记录版本 3、工作区版本 5。Agent 会话正文在轮次表里，备份不再要求 `document` 里保存整份会话 JSON。

## 3. 校验

隔离副本上核对：

- 条目数不变，来源 ID、条目 ID 都能对上。
- `payload_json` 里的完整提示词还在，长度与迁移前一致。
- `preview` 等于描述或提示词的前 120 字，且不超过 120 字。
- `tags_json`、`description`、`template_id` 与原文一致。
- 未知版本、损坏 JSON、备份冲突时停止，不删记录。

## 4. 恢复

启动失败且还没有新写入时，用对应 `schema-backups` 目录里的一致备份恢复工作区库，不要拿备份覆盖已经有新封面或新条目的库。恢复前先停服务。备份目录里的 `manifest.json` 必须通过现有校验。

已经迁到版本 5 并产生新写入后，不能直接用迁移前备份覆盖。先另存当前库，再按当时的备份和新增数据决定回退范围。

## 5. 隔离副本演练记录

`server/loading-migration-rehearsal.mjs` 已用 backup API 复制六库到 `outputs/loading-migration-rehearsal/`，只在副本上执行迁移。当前工作区库已是版本 5，反推库已是版本 3。

副本结果：1745 条全部回填，摘要不一致 0 条，完整提示词仍在 `payload_json`，副本版本为 5。程序版本 `v0.18.14`。Agent 库副本版本是 3，不是 2。
