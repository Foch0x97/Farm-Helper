<p align="center">
  <img src="web/public/icon.png" width="112" height="112" alt="经典农场助手图标">
</p>

<h1 align="center">经典农场助手</h1>

<p align="center">支持应用宝、腾讯电脑管家和手游助手扫码登录微信账号，掉线后可自动重连。农牧场按账号配置，作物成熟前可派宠物守护，牧场可按顺序轮养。</p>

<p align="center">
  <a href="https://github.com/Foch0x97/Farm-Helper/releases/latest"><strong>下载最新版本</strong></a>
  &nbsp;·&nbsp; <a href="#docker-compose">Docker 部署</a>
  &nbsp;·&nbsp; <a href="#源码运行">源码运行</a>
</p>

<p align="center">
  <a href="#功能概览">功能概览</a>
  &nbsp;·&nbsp; <a href="#项目文档">项目文档</a>
  &nbsp;·&nbsp; <a href="CHANGELOG.md">更新日志</a>
</p>

---

## 功能概览

| 农场与牧场 | 游戏账号 | 日常功能 |
| --- | --- | --- |
| 种养、巡查、好友互动与批量操作 | QQ 与微信账号、卡密注册、个人通知 | 背包、图鉴、收支记录、商城与活动 |

[查看详细功能和界面截图 →](docs/features.md)

## 快速开始

最新版本 **v1.1.0**：新增宠物旅行、密友互动、稀有商店、独立任务中心和多渠道通知，并加入护主犬好友专属帮忙巡查与主题配色。详细变更见[更新日志](CHANGELOG.md)。

### 环境要求

| 运行方式 | 需要准备 |
| --- | --- |
| 源码运行 | Node.js 20.19.x 或 22.12 及以上版本、pnpm 10.30.2。通过 Git 获取和更新源码时需要 Git，使用 Linux 管理脚本时需要 Bash。 |
| Docker Compose | Docker 和 Docker Compose v2。需要自己构建镜像时启用 BuildKit。 |
| 下载后运行 | 从 [Releases](https://github.com/Foch0x97/Farm-Helper/releases) 下载与系统和架构匹配的可执行文件，无需解压。Windows x64 下载 `Farm-Helper.exe`。运行机器无需另装 Node.js 或 pnpm。 |

面板默认使用 `3007` 端口。启动前确认端口可用、数据目录可写，运行环境能够访问游戏服务。

### 源码运行

从源码目录执行：

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

打开 `http://localhost:3007`。

### Docker Compose

Compose 默认从 [Docker Hub](https://hub.docker.com/r/foch0x97/farm-helper) 拉取 `foch0x97/farm-helper:latest`，支持 Linux amd64 和 arm64。首次部署执行：

```bash
git clone https://github.com/Foch0x97/Farm-Helper.git
cd Farm-Helper
docker compose pull
docker compose up -d --no-build
docker compose ps
```

访问 `http://服务器IP:3007`。通过项目根目录 `.env` 中的 `PORT` 修改宿主机端口。

已有部署请按 [Docker 更新与镜像迁移](docs/deployment.md#docker-更新与镜像迁移) 保留数据卷并切换镜像。

[首次登录与 Linux 后台运行 →](docs/deployment.md)

## 配置说明

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `ADMIN_PORT` | `3007` | 源码或可执行文件启动时的面板监听端口。默认 Compose 配置把容器内端口设为 `3007`。 |
| `PORT` | `3007` | Compose 宿主机映射端口，在项目根目录的 `.env` 设置。 |
| `FARM_IMAGE` | `foch0x97/farm-helper:latest` | Compose 的面板和会话宿主共用的镜像名。可指定 Docker Hub 版本或本地构建的镜像。 |
| `TZ` | `Asia/Shanghai` | Compose 容器时区，在根目录的 `.env` 设置。游戏任务使用面板里的「系统时区」。 |
| `NODE_ENV` | Compose 固定为 `production` | 在 Compose 中启用生产运行环境。 |
| `LOG_LEVEL` | `info` | 后端日志级别。Compose 中如需覆盖，将变量加入对应服务的 `environment`。 |
| `FARM_DATA_DIR` | 见下方数据位置 | 指定后端数据目录。 |
| `FARM_ADMIN_INITIAL_PASSWORD` | 由部署者设置 | 初始化管理员密码。通过 Compose 部署时可在 `.env` 设置。 |
| `FARM_PANEL_PUBLIC_URL` | 空 | 供重新授权通知使用的面板访问地址，例如 `https://farm.example.com`。 |
| `NODE_IMAGE` / `PNPM_VERSION` / `NPM_REGISTRY` | `node:20.19.6-alpine3.21` / `10.30.2` / `https://registry.npmjs.org/` | 使用 `docker-compose.build.yml` 源码构建时的基础镜像、pnpm 版本和依赖源，可通过根目录的 `.env` 覆盖。 |

例如，Docker Compose 要把面板映射到宿主机的 `3008`，在 `.env` 设置 `PORT=3008`。源码运行时，可在 Windows CMD 执行 `set ADMIN_PORT=3008`，再在同一窗口执行 `pnpm dev`。

[登录、通知与农牧场策略 →](docs/settings.md)

## 数据与备份

| 运行方式 | 默认数据位置 |
| --- | --- |
| 源码运行 | `core/data/` |
| Docker Compose | 容器的 `/app/core/data` 对应 `qq-farm-data` 命名卷，日志和会话运行目录另有独立卷。 |
| 下载后运行 | 可执行文件同级的 `data/`。 |

升级或迁移前，停止面板和会话宿主，成套备份数据目录及运行目录。加密备份可校验并恢复到新目录，备份密钥需单独保存。详见[备份与恢复命令](docs/tools.md#备份与恢复)。

## 项目文档

| 使用 | 开发与维护 |
| --- | --- |
| [功能与截图](docs/features.md) · [面板配置](docs/settings.md) · [部署与升级](docs/deployment.md) | [技术栈与项目结构](docs/development.md) · [工具与专题索引](docs/README.md) · [更新日志](CHANGELOG.md) |

---

<h2 align="center">支持项目</h2>

<p align="center"><strong>谢谢你使用经典农场助手！</strong></p>

<p align="center">
  如果它帮你省下了打理农场和牧场的时间，欢迎请我喝杯咖啡。<br>
  你的支持会用在后续的开发、测试和维护上。
</p>

<table align="center">
  <tbody>
    <tr>
      <td align="center"><a href="docs/images/sponsor/wechat-pay.jpg"><img src="docs/images/sponsor/wechat-pay.jpg" alt="微信支付捐赠二维码" width="180"></a></td>
      <td align="center"><a href="docs/images/sponsor/alipay.jpg"><img src="docs/images/sponsor/alipay.jpg" alt="支付宝捐赠二维码" width="180"></a></td>
    </tr>
  </tbody>
</table>

<p align="center">也感谢每一位点 Star、反馈问题、分享使用体验的朋友。</p>

---

<p align="center"><strong>免责声明：本项目免费提供，仅供个人学习与研究。禁止用于商业用途、付费分发、付费代挂或其他营利服务。请遵守游戏服务条款，并自行承担使用风险。</strong></p>
