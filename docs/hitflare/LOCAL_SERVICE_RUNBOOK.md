# HitFlare 本地体验服务拉起手册

本地验收要同时有两个进程。只开页面时，登录会显示「请求失败」。

- 页面：`http://127.0.0.1:3000/login`，在 `web/` 里用 Vite 启动。
- 接口：`http://127.0.0.1:3002`，由页面把 `/api` 转到这里。
- 项目目录：`/Users/jets2026/Documents/Codex/HitFlare`。
- 数据目录：项目里的 `data/`。不要换成线上数据，也不要重新生成钥匙。
- 钥匙文件：`.local/keyring.env`，只在启动时加载，不要把内容写进文档或聊天。

`scripts/ops/local-app.sh` 不带参数时会占用 3000，并且不会读取钥匙。本地体验不要直接执行 `scripts/ops/local-app.sh start`。

## 启动

在项目根目录执行。接口命令会留在后台，页面命令留在当前终端，不要关掉这个终端。

```bash
cd /Users/jets2026/Documents/Codex/HitFlare
set -a
. ./.local/keyring.env
. ./.env
set +a
PORT=3002 HOST=127.0.0.1 scripts/ops/local-app.sh start
cd web
npm run dev
```

接口日志在 `.local/hitflare.log`，进程号在 `.local/hitflare.pid`。

第一次缺少依赖时，分别在 `server/` 和 `web/` 安装后再启动。已经有 `node_modules` 就不要重复安装。

## 确认已经起来

```bash
curl -fsS http://127.0.0.1:3002/api/health
curl -fsS -H 'Accept: text/html' -o /dev/null -w 'login=%{http_code}\n' http://127.0.0.1:3000/login
curl -fsS -o /dev/null -w 'api=%{http_code}\n' http://127.0.0.1:3000/api/health
```

三项都正常时，健康检查返回 `{"status":"ok","app":"HitFlare","templates":3}`，后两项都是 200。然后用浏览器打开 `http://127.0.0.1:3000/login`。用本地已有账号登录。错误账号应返回「邮箱或密码错误」，这表示接口已经通了。

## 停止

先在跑 Vite 的终端按 Ctrl-C。再回到项目根目录停止接口：

```bash
cd /Users/jets2026/Documents/Codex/HitFlare
scripts/ops/local-app.sh stop
```

## 挂了以后先看哪里

按这个顺序看，不要先删数据库或钥匙。

1. 页面打得开，但登录提示请求失败：接口没在 3002。看 `.local/hitflare.log` 的最后一段。
2. 日志写 `HITFLARE_KEYRING is required`：启动时没有加载 `.local/keyring.env`。按上面的启动命令重来。
3. 日志写 `Data directory is locked`：上一次接口异常退出，锁还留着。先看锁里的进程是不是还活着：

```bash
python3 - <<'PY'
import json, os
from pathlib import Path
for name in ("data.hitflare-lock/owner.json", "data/.hitflare-lock/owner.json"):
    path = Path(name)
    print(name, path.exists())
    if not path.exists():
        continue
    owner = json.loads(path.read_text())
    pid = int(owner.get("pid", -1))
    try:
        os.kill(pid, 0)
        alive = True
    except OSError:
        alive = False
    print({"pid": pid, "mode": owner.get("mode"), "alive": alive})
PY
```

进程还活着，就不要动锁，先停掉那个接口进程。进程已经不在，才把锁目录移开再启动：

```bash
mkdir -p .local/stale-locks
mv data.hitflare-lock .local/stale-locks/data.hitflare-lock-$(date +%Y%m%d-%H%M%S)
```

`data/.hitflare-lock` 也按同样办法处理。不要删除 `data/` 里的数据库。

4. `http://127.0.0.1:3000/` 返回空的 404：Vite 是在项目根目录启动的。停掉它，进入 `web/` 再执行 `npm run dev`。
5. 3000 被接口占用：接口用了默认端口。停掉接口，用 `PORT=3002` 重新启动，再启动页面。
6. 只打开了页面终端，关掉后页面也没了。Vite 跟这个终端走，终端要留着。

## 不要做

- 不要把线上的 `/opt/hitflare-release-52a959d/data` 拷到本地当体验数据。
- 不要重新生成 `HITFLARE_KEYRING`。钥匙丢了，已经保存的渠道密钥解不开。
- 不要在接口还活着的时候删除 `data.hitflare-lock`。
- 不要为了本地验收去重启线上 `hitflare.service`。
