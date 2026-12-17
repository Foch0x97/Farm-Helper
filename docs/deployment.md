# 部署与升级

[环境要求和启动命令](../README.md#开始使用) · [面板配置](settings.md) · [数据与备份](../README.md#数据与备份)

> 本指南的账户设置按当前 master 源码说明。最近正式发布版为 v1.3.0，新增的普通用户自助改名、改密入口尚未包含在该版下载文件和 Docker 镜像中。详见[未发布更新](../CHANGELOG.md#未发布)。

## 首次使用

1. 在运行助手的机器上打开面板，以 `admin` / `admin` 进入密码设置。保存新密码后重新登录。远程或 Docker 部署可以用 `FARM_ADMIN_INITIAL_PASSWORD` 初始化。
2. 从左侧账号菜单选择「添加账号」，按游戏账号所属平台登录。微信选择「微信登录」，可切换应用宝、腾讯电脑管家或手游助手。QQ 扫码需先配置兼容的 [qq-miniapp-auth 服务](https://github.com/liyangpengs/qq-miniapp-auth)及签名。已取得 Code 的账号也可手动输入 Code。
3. 微信扫码时备注可留空。新增账号默认用微信昵称，编辑账号留空时保留原备注。扫码确认后看弹窗里的授权保存结果和连接状态，确认在线后再开启所需的农场、牧场和好友策略。
4. 已保存授权的微信账号可开启掉线自动重连。默认离线 3 分钟后尝试，每次掉线最多重试 3 次。授权失效时可能需要重新扫码。

## Linux 后台管理

Linux 长期运行可用 `bash start.sh` 启动，`bash status.sh` 查看状态。更新时先执行 `git pull --ff-only origin master`，再执行 `bash update.sh` 构建并应用当前源码。需要回滚时可用 `bash rollback.sh all`。

Linux 管理脚本会启动独立的会话宿主。仅更新后端并接回已有在线会话，需保持宿主运行且版本兼容。`bash stop.sh all` 会结束全部服务与会话。

| Linux 管理操作 | 命令 |
| --- | --- |
| 单独更新前端或后端 | `bash update.sh web` 或 `bash update.sh backend` |
| 查看进程和会话状态 | `bash status.sh --json` |
| 回退前端、后端或配套版本 | `bash rollback.sh web`、`bash rollback.sh backend` 或 `bash rollback.sh all` |
| 暂停后端并保留游戏会话 | `bash stop.sh backend`，再用 `bash start.sh` 恢复面板 |
| 查看完整构建输出 | 在启动或更新命令后加 `--verbose` |

通过 Linux 管理脚本启动的部署，也可在「通用设置 → 系统设置 → 版本更新」检查更新，选择仅拉取代码或拉取并更新。回滚可用性取决于历史版本备份及其与当前会话宿主的兼容性。

## Docker 更新与镜像迁移

在原 Compose 项目目录操作，并继续使用原项目名和数据卷。由 Git 管理的 Compose 文件先更新到新版本。使用自定义 Compose 文件或 `.env` 时，确认 `qq-farm-bot` 和 `session-host` 最终都使用 `foch0x97/farm-helper:latest`。

```bash
docker compose config --images
docker compose pull
docker compose up -d --no-build
docker compose ps
```

如需固定版本，在 `.env` 设置 `FARM_IMAGE=foch0x97/farm-helper:v1.2.0`。两个服务使用同一个镜像，面板会等待会话宿主就绪。

### 从源码构建镜像

默认 Compose 只拉取镜像。需要从当前源码构建时执行：

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml build
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --no-build
```

本地覆盖变量可写入未跟踪的 `.env.local`，并给每条 Compose 命令添加 `--env-file .env.local`。

| Compose 数据卷 | 用途 |
| --- | --- |
| `qq-farm-data` | 面板数据、账号配置与授权 |
| `qq-farm-logs` | 运行日志 |
| `qq-farm-runtime` | 会话宿主使用的数据与运行目录 |

### 镜像构建变量

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `NODE_IMAGE` | `node:20.19.6-alpine3.21` | 构建与运行的基础镜像。 |
| `PNPM_VERSION` | `10.30.2` | 构建时安装的包管理器版本。 |
| `NPM_REGISTRY` | `https://registry.npmjs.org/` | 构建依赖下载源。 |

以上变量在使用 `docker-compose.build.yml` 时生效，通过根目录 `.env` 或指定的环境文件覆盖。

## 独立文件与 Windows 图形化启动器

### Windows 单文件图形化版本（推荐）

下载单文件 `Farm-Helper.exe` 到任意目录直接双击运行（无需额外目录、无需安装 Node.js、无命令行黑框）：

> **首次启动说明**：单文件版**首次启动时会自动将内置运行环境解压至系统本地缓存目录，耗时约 3～10 秒**（界面会提示并显示进度）；初始化完成后，后续启动均会直接秒开。账号配置与运行数据仍保存在 `Farm-Helper.exe` 同级的 `data/` 与 `runtime/` 目录中。

- **修改端口**：默认 `3007`，支持修改为 `1024–65535` 内任意可用端口并自动记忆。
- **局域网共享**：默认仅本机（`127.0.0.1`）访问；打开开关后切换为 `0.0.0.0`，界面自动展示并支持一键复制本机与局域网访问地址。
- **Windows 原生通知**：默认开启，自动监听面板通知中心并将账号下线、微信重新授权、活动截止提醒、神秘商人到货、牧场福利及运行日报推送到 Windows 10/11 系统通知中心（以「经典农场助手」及项目图标归组），界面提供一键「测试」按钮。
- **启动 / 停止 / 重启**：内置服务状态指示、一键打开浏览器面板、可折叠运行日志与系统托盘最小化；退出启动器时自动清理后台服务进程。
- **项目与数据入口**：内置永久仓库链接（`https://github.com/Foch0x97/Farm-Helper`）、版本信息与数据目录（同级 `data/`、`runtime/`）快捷打开按钮。

![Windows 图形化启动器界面，支持端口、局域网共享、原生通知与服务启停](images/current/win-launcher.jpg)

### Linux / macOS 独立文件

Linux/macOS 在终端进入文件所在目录，添加执行权限后启动。Linux x64 示例：

```bash
chmod +x ./Farm-Helper-linux-x64
./Farm-Helper-linux-x64
```

macOS 对应使用 `Farm-Helper-macos-x64` 或 `Farm-Helper-macos-arm64`。面板默认地址为 `http://localhost:3007`，运行数据保存在程序同级目录。
