# 部署与升级

[环境要求和启动命令](../README.md#开始使用) · [面板配置](settings.md) · [数据与备份](../README.md#数据与备份)

> 本文适用于 v1.4.1。运行环境与扫码渠道说明见下文，功能变化见[更新日志](../CHANGELOG.md)。

## 首次使用

1. 在运行助手的机器上打开面板，以 `admin` / `admin` 进入密码设置。保存新密码后重新登录。远程或 Docker 部署可以用 `FARM_ADMIN_INITIAL_PASSWORD` 初始化。
2. 从左侧账号菜单选择「添加账号」。QQ 支持「输入 Code 登录」以及管理员开启后的「QQ 扫码登录」（支持 Docker 伴生 NapCat 容器、Windows 单文件内置 NapCat 与外接 NapCat 网关接入方式）。微信选择「微信登录」，支持应用宝、手游助手与腾讯电脑管家扫码。普通用户可选平台由管理员在「用户管理」中设置。

   - **Docker 伴生 NapCat 容器（推荐 Docker 用户）**：项目内置可选的 `napcat` profile 与 `qq-miniapp-openauth` 插件，在 Compose 目录执行 `docker compose --profile napcat up -d --build` 启动伴生容器后，管理员在「通用设置 → 系统设置 → QQ 扫码登录（NapCat）」开启开关并选择「Docker 伴生容器」，点击「检测连接」确认就绪后保存即可（无需填写网关地址与接口签名，容器间通过只读共享凭据卷通信，不对外暴露 6099 端口）。
   - **Windows 内置 NapCat（免部署单文件）**：使用 `pnpm package:win-gui:napcat` 构建的 `Farm-Helper.exe` 会内置 NapCat Windows 运行环境与 `qq-miniapp-openauth` 插件。程序启动时自动在本机拉起内置 NapCat，无需 Docker、无需另行部署；管理员在「通用设置 → 系统设置 → QQ 扫码登录（NapCat）」开启开关并确认模式为「内置 NapCat（免部署）」即可扫码。内置 NapCat 的凭据、配置、缓存和日志保存在 exe 同级 `data/napcat/` 与 `data/logs/napcat.log`。
   - **外接 NapCat 网关（兼容单文件/裸机/远程网关）**：管理员可在同一配置卡选择「外接 NapCat 网关」，填写 [qq-miniapp-auth](https://github.com/liyangpengs/qq-miniapp-auth) 的服务地址（默认端口 8787）与 `API_SIGNING_SECRET`。开启后，获准使用 QQ 的普通用户即可使用 QQ 扫码登录。
   - **注意**：内置 NapCat 使用独立的 PC QQ 登录态，同一个 QQ 账号不能同时在本机官方 PC QQ 或另一台电脑的 QQ 上登录，否则手机确认后会被 QQ 服务器拒绝并提示「当前账号已登录，无法重复登录」。扫码前请退出该账号在电脑端 QQ 的登录（手机 QQ 保持在线即可），或改用未在电脑端登录的 QQ 账号。
3. 微信扫码时备注可留空。新增账号默认用微信昵称，编辑账号留空时保留原备注。扫码确认后看弹窗里的授权保存结果和连接状态，确认在线后再开启所需的农场、牧场和好友策略。
4. 已保存授权的微信账号支持掉线自动重连（默认离线 3 分钟后尝试，每次掉线最多重试 3 次），容器或进程重启后也会自动刷新已保存授权恢复在线。授权失效时可能需要重新扫码。

## 添加到主屏幕

源码新版包含主屏应用描述与项目图标。在 HTTPS 地址或本机 localhost 打开面板，可使用浏览器的安装应用或添加到主屏幕功能，以独立窗口进入助手。手机浏览器是否提供安装入口取决于系统与浏览器支持，局域网 HTTP 地址通常需要先配置 HTTPS。

已安装应用沿用当前站点的登录流程，页面和游戏接口实时访问服务器；升级仍使用面板现有的新版提示。手机布局保留底部安全区域。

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

在原 Compose 项目目录操作，并继续使用原项目名和数据卷。由 Git 管理的 Compose 文件先更新到新版本。使用自定义 Compose 文件或 `.env` 时，确认 `farm-helper` 和 `session-host` 最终都使用 `foch0x97/farm-helper:latest`。

> **老用户升级提醒**：如果升级自早期版本的 Compose 文件，请继续沿用原有数据卷名或宿主机目录挂载，不要直接用新版默认命名卷覆盖，避免挂载到新的空卷导致看不到原有数据。

```bash
docker compose config --images
docker compose pull
docker compose up -d --no-build
docker compose ps
```

如需固定版本，在 `.env` 设置 `FARM_IMAGE=foch0x97/farm-helper:v1.4.1`。两个服务使用同一个镜像，面板会等待会话宿主就绪。

### 从源码构建镜像

默认 Compose 只拉取镜像。需要从当前源码构建时执行：

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml build
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --no-build
```

本地覆盖变量可写入未跟踪的 `.env.local`，并给每条 Compose 命令添加 `--env-file .env.local`。

| Compose 数据卷 | 用途 |
| --- | --- |
| `farm-helper-data` | 面板数据、账号配置与授权 |
| `farm-helper-logs` | 运行日志 |
| `farm-helper-runtime` | 会话宿主使用的数据与运行目录 |
| `farm-helper-napcat-auth` | 启用 `--profile napcat` 时伴生容器与面板只读共享的认证凭据 |
| `farm-helper-napcat-config` | 启用 `--profile napcat` 时伴生 NapCat 配置与插件配置 |
| `farm-helper-napcat-qq` | 启用 `--profile napcat` 时伴生容器的 QQ 运行目录 |

### 镜像构建变量

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `NODE_IMAGE` | `node:22.24.0-alpine` | 构建与运行的基础镜像。 |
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
- **启动 / 停止 / 重启与外观材质**：内置服务状态指示、一键打开浏览器面板、可折叠运行日志、系统托盘最小化，以及与 WebUI 同源的 4 套表面材质（清霜 / 晴空 / 云灰 / 松影）和浅色 / 深色 / 跟随系统切换；退出启动器时自动清理后台服务进程。
- **项目与数据入口**：内置永久仓库链接（`https://github.com/Foch0x97/Farm-Helper`）、版本信息与数据目录（同级 `data/`、`runtime/`）快捷打开按钮。

#### 免部署 QQ 扫码登录（内置 NapCat 构建）

默认的 `pnpm package:win-gui` 不会携带 NapCat，保持约 50 MB 的轻量单文件。需要 Windows 单文件免 Docker 扫码登录时，在仓库根目录执行：

```bash
pnpm install --frozen-lockfile
pnpm package:win-gui:napcat
```

构建脚本 `tools/prepare-win-napcat.cjs` 会下载固定版本的 NapCat Shell Windows Node 运行包（`4.18.42`，来自 `juju114514/napcat-mirror` 发布页）并校验 SHA-256，解压到 `vendor/napcat-win/`，拷贝仓库自带的 `napcat/plugins/qq-miniapp-openauth` 插件并加入 NapCat 官方插件白名单，随后 `tools/build-win-gui.cjs --with-napcat` 将它一并封装进 `releases/Farm-Helper.exe`（最终约 260 MB，首次启动解包与初始化时间也会相应增加）。`vendor/` 已被忽略，不会提交进仓库。

本地已准备好内置目录时可通过 `FARM_BUNDLED_NAPCAT_DIR` 指定目录跳过下载；也可以手动执行 `node tools/prepare-win-napcat.cjs --force` 重新准备。需要提醒使用者：内置 NapCat 是第三方 QQ 客户端运行环境，构建与分发前请自行评估其来源、许可与安全风险；同一 QQ 账号不要与电脑端官方 QQ 同时在线。

![Windows 图形化启动器界面，支持端口、局域网共享、原生通知与服务启停](images/current/win-launcher.jpg)

### Linux / macOS 独立文件

Linux/macOS 在终端进入文件所在目录，添加执行权限后启动。Linux x64 示例：

```bash
chmod +x ./Farm-Helper-linux-x64
./Farm-Helper-linux-x64
```

macOS 对应使用 `Farm-Helper-macos-x64` 或 `Farm-Helper-macos-arm64`。面板默认地址为 `http://localhost:3007`，运行数据保存在程序同级目录。


## 运行环境基线

源码构建与部署需要 Node.js 22.12 或更新版本，推荐 22.24.0 LTS，包管理器使用 pnpm 10.30.2。低于 Node 22.12 会在启动前提示升级；切换 Node 后重新执行 `pnpm install --frozen-lockfile` 与完整构建，账号和配置保持原位置。

Docker 构建默认使用 `node:22.24.0-alpine`。Windows 单文件图形化版本内置 Node 22.24.0，无需自行安装 Node；首次启动解包稍慢，后续启动使用缓存。Linux/macOS 独立文件同样内置 Node 22 运行时，macOS 产物在发布前执行签名校验和独立运行检查。
