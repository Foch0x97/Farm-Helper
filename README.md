<p align="center">
  <img src="web/public/icon.png" width="112" height="112" alt="经典农场助手">
</p>

<h1 align="center">经典农场助手</h1>

<p align="center">
  多账号托管 <strong>农场 / 牧场 / 餐厅</strong> 三大空间，独有餐厅 <strong>「创意工坊」</strong> 全服装修方案共享与 2.5D 可视化房间布置。<br>
  按自己的节奏巡查、种养、经营与照顾好友，把日常任务、库存、装修方案与通知放进同一个面板。
</p>

<p align="center">
  <a href="https://github.com/Foch0x97/Farm-Helper/releases/latest"><strong>下载最新正式版</strong></a>
  &nbsp;·&nbsp; <a href="#docker-compose">Docker 部署</a>
  &nbsp;·&nbsp; <a href="https://hub.docker.com/r/foch0x97/farm-helper">Docker Hub</a>
  &nbsp;·&nbsp; <a href="docs/features.md">功能与截图</a>
  &nbsp;·&nbsp; <a href="CHANGELOG.md">更新日志</a>
  &nbsp;·&nbsp; <a href="AI_POLICY.md">许可与 AI 政策</a>
</p>

<p align="center">
  <a href="https://foch0x97.github.io/Farm-Helper/">
    <img src="docs/images/current/preview-cover-crystal.jpg" alt="点击进入经典农场助手在线交互预览" width="100%">
  </a>
</p>

> [!TIP]
> **核心特色：餐厅「创意工坊」上线**（`v1.4.14`）
>
> - **全服抄作业**：内置精选高分/快上菜/视差布局与全服共享装修方案，真实 2.5D 家具与地毯精灵预览，支持按**综合人气、收藏数、使用人数、装修分、送菜速度**与尺寸/标签筛选。
> - **一键应用与智能扩建**：选定方案后在线立即按当前规模稳妥重排铺放，升级解锁桌椅/灶台或扩建后自动零钻石补齐；支持在「房间布置」中切换浏览/编辑模式，原地升级、四向旋转、单件/批量换肤并内置动线校验防堵门。
> - **署名投稿与收藏管理**：保存房间布局即可直接投稿到创意工坊，支持收藏夹、发布修订版与随时撤回下架。

## 功能概览

全新光学液态玻璃控制中心，按原版游戏心智将农场、牧场与餐厅划分为「游戏日常」「自动托管」「系统管理」三层架构。顶部支持「农场 / 牧场 / 餐厅」一键瞬切与三空间活动独立分流；首页采用 6 大模块自由编排看板，自动策略采用响应式三列 Bento 卡片网格，支持 4 套表面材质（清霜薄荷、晴空琉璃、素雅云灰、松影暮夜）、6 套强调色（深浅独立记忆）与独立外观实时调参。

| 打理农牧场与餐厅 | 好友与宠物 | 查看与管理 |
| --- | --- | --- |
| 按账号设置种植、养殖、施肥与餐厅巡查策略 | 偷取、帮忙、密友互助、分组、禁偷与好友偷师 | 仓库、三空间图鉴、珍藏室、节令日历与收益分析 |
| 批量操作、静默时段、大小号收获联动 | 护主犬好友专属帮忙与独立巡查间隔 | 6 大可编排首页模块、运行监控与多模块日志筛选 |
| 背包智能比较、全量优先种子、顺序轮养、自动上菜补货 | 宠物看护喂食、装扮与精细化宠物旅行 | 农场/牧场/餐厅活动一键领奖、商店、闪耀装扮与装修 |

微信扫码支持应用宝、手游助手与腾讯电脑管家，已保存授权支持掉线自动重连、持续续期提醒及重启后自动恢复；QQ 支持手动 Code 登录与管理员开启的 QQ 扫码登录（支持可选 **Docker 伴生 NapCat 容器 + 内置 OpenAuth 插件**，同时保留外接 NapCat 网关）。面板同时提供用户与卡密管理（注册卡支持配置初始账号额度）、验证器二次验证、双栏多渠道通知、结构化安全审计与全链路运行日报。

页面截图与操作细节见[功能与截图](docs/features.md)，验证范围见[使用限制](docs/feature-expansion.md)。

## 开始使用

| 运行方式 | 环境要求 |
| --- | --- |
| 独立可执行文件 | Windows x64、Linux x64、macOS Intel 或 Apple 芯片，运行机器无需另装 Node.js。 |
| Docker | Docker 与 Docker Compose v2，镜像支持 Linux amd64、arm64。 |
| 源码 | Node.js 22.12 及以上版本（推荐 22.24.0 LTS）、pnpm 10.30.2；Git 用于获取与更新源码，Linux 管理脚本需要 Bash。 |

面板默认端口为 `3007`。首次登录、扫码、后台运行及升级步骤见[部署指南](docs/deployment.md)。

### 下载运行

从 [Releases](https://github.com/Foch0x97/Farm-Helper/releases/latest) 选择对应系统文件。Windows 下载单文件图形化版 `Farm-Helper.exe`，无需解压、无需安装 Node.js，直接双击运行（无命令行黑框，支持修改端口、开关局域网共享、一键启动/停止，并将面板通知同步推送至 Windows 原生通知中心），默认地址 `http://127.0.0.1:3007`。

> **提示**：Windows 单文件版**首次启动需解压内置运行环境，耗时约 3～10 秒**，界面会显示初始化进度；之后再次启动将直接秒开，无需重复等待。

其他平台的启动命令见[部署指南](docs/deployment.md)。

### Docker Compose

```bash
git clone https://github.com/Foch0x97/Farm-Helper.git
cd Farm-Helper
docker compose pull
docker compose up -d --no-build
docker compose ps
```

打开 `http://服务器IP:3007`。默认镜像为 `foch0x97/farm-helper:latest`（也同步提供 GitHub Container Registry 官方镜像 `ghcr.io/foch0x97/farm-helper:latest`，可通过 `.env` 设置 `FARM_IMAGE` 切换），面板与会话宿主使用同一镜像。修改 `.env` 中的 `PORT` 可调整宿主机端口。

如需启用内置 **Docker 伴生 NapCat 容器**支持 QQ 扫码登录（默认不启动、零额外开销），可执行：

```bash
docker compose --profile napcat up -d --build
```

升级沿用原 Compose 项目名、挂载目录和数据卷。固定版本、群晖迁移及从源码构建镜像见[部署与升级](docs/deployment.md#docker-更新与镜像迁移)。

### 源码运行

```bash
git clone https://github.com/Foch0x97/Farm-Helper.git
cd Farm-Helper
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

打开 `http://localhost:3007`。前后端分开开发、类型检查和构建命令见[开发参考](docs/development.md)。

## 环境变量

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `ADMIN_PORT` | `3007` | 源码与独立文件的面板端口，通过进程环境变量或 Windows 启动器界面设置。 |
| `ADMIN_HOST` | `0.0.0.0` | 面板监听地址（`127.0.0.1` 仅本机，`0.0.0.0` 允许局域网访问）；Windows 启动器默认仅本机，可一键切换局域网共享。 |
| `PORT` | `3007` | Compose 宿主机映射端口。 |
| `FARM_IMAGE` | `foch0x97/farm-helper:latest` | 两个 Compose 服务共用的镜像，可固定发布版本或切换为 `ghcr.io/foch0x97/farm-helper:latest`。 |
| `TZ` | `Asia/Shanghai` | Compose 容器时区（游戏任务与日常巡查统一采用北京时间）。 |
| `FARM_DATA_DIR` | 见下表 | 自定义后端数据目录。 |
| `FARM_RUNTIME_DIR` | 源码默认根目录 `runtime/` | 会话与部署运行目录，迁移时和数据一起保留。 |
| `FARM_ADMIN_INITIAL_PASSWORD` | 由部署者设置 | 初始化管理员密码。 |
| `FARM_UPDATE_CHECK_URL` | 空（自动使用内置多源降级） | 可选，自定义版本检查 JSON 地址，适用于网络受限环境。 |
| `FARM_PANEL_PUBLIC_URL` | 空 | 重新登录通知使用的面板访问地址。 |
| `LOG_LEVEL` | `info` | 后端日志级别。Compose 覆盖时加入服务的 `environment`。 |

根目录 `.env` 用于 Compose 插值。可从 [环境变量示例](.env.example) 复制一份 `.env.local`，通过 `docker compose --env-file .env.local …` 加载本地配置。源码与独立文件使用进程环境变量，例如 Windows CMD 的 `set ADMIN_PORT=3008`。

账号策略、静默时段、通知渠道和宠物设置见[面板配置](docs/settings.md)。镜像源码构建变量见[部署指南](docs/deployment.md#从源码构建镜像)。

## 数据与备份

| 运行方式 | 默认位置 |
| --- | --- |
| 源码 | 数据在 `core/data/`，运行状态在根目录 `runtime/`。 |
| Docker Compose | 数据、日志和运行状态分别保存在 `farm-helper-data`、`farm-helper-logs`、`farm-helper-runtime` 卷。 |
| 独立可执行文件 | 程序同级的 `data/` 与 `runtime/`。 |

迁移前停止面板与会话宿主，成套保存数据和运行目录。使用加密备份时单独保存备份密钥。具体命令见[备份与恢复](docs/tools.md#备份与恢复)。

## 项目文档

| 了解与使用 | 部署与维护 |
| --- | --- |
| [功能与截图](docs/features.md) · [配置指南](docs/settings.md) | [部署与升级](docs/deployment.md) · [开发参考](docs/development.md) |
| [使用限制与验证范围](docs/feature-expansion.md) | [工具与专题索引](docs/README.md) · [更新日志](CHANGELOG.md) |

---

<h2 align="center">支持项目</h2>

<p align="center"><strong>谢谢你使用经典农场助手！</strong></p>

<p align="center">
  如果它帮你省下了打理农场、牧场与餐厅的时间，欢迎送我点token。<br>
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

<p align="center"><strong>使用许可与免责声明：本项目自有代码适用非商业专有许可（<a href="LICENSE">LICENSE</a> / <a href="NOTICE">NOTICE</a> / <a href="AI_POLICY.md">AI 使用政策</a>），仅供个人非商业学习与研究。未经书面许可，禁止用于商业用途、收费分发、付费代挂/托管，亦不得复制、改写或移植并入其他项目（无论是否借助 AI）或用于 AI 训练与数据挖掘。请遵守游戏服务条款，并自行承担使用风险。</strong></p>

<p align="center"><sub>Copyright &copy; 2026-2027 Foch0x97 (Farm-Helper). All Rights Reserved (<code>LicenseRef-Farm-Helper-NonCommercial</code>). Without prior explicit written authorization, copying, adapting, AI-assisted porting into external projects, redistribution, and AI training / TDM are strictly prohibited.</sub></p>
