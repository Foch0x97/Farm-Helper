# 开发参考

## 技术栈

| 模块 | 技术与用途 |
| --- | --- |
| Web 面板 | Vue 3、TypeScript、Vite。Naive UI 和 UnoCSS 用于界面，Vue Router 管理页面路由，Pinia 管理状态。 |
| 后端 | Node.js、TypeScript、Express。Express 提供管理 API，Socket.IO 向面板推送账号状态和日志，Winston 记录服务端日志。 |
| 游戏连接与账号任务 | `ws` 建立游戏 WebSocket 连接，`protobufjs` 编解码 Protobuf 消息。Node.js 子进程和 Worker 线程承载账号任务及游戏连接，独立会话宿主通过本地 IPC 与后端通信。 |
| 数据存储 | 账号及设置保存在实例的本地数据目录。 |
| 构建与发布 | pnpm Workspace 管理多包仓库，Turborepo 调度构建任务。Docker Compose 用于容器部署，`tools/build-win-gui.cjs` 构建 Windows 单文件无黑框图形化 `Farm-Helper.exe`，`pkg` 用于生成 Linux/macOS 独立可执行文件。 |
| 开发与检查 | ESLint 检查代码，`tsc` 和 `vue-tsc` 检查类型，前后端测试使用 Node.js 内置的 `node:test`。 |

## 项目结构

Web 面板调用后端 API 管理账号，通过 Socket.IO 接收状态和日志。后端为各账号启动独立 Worker 执行业务任务。配置了独立会话宿主时，由宿主维持游戏连接，Worker 通过本地通信接入。

```text
Farm-Helper/
├── core/                       # 后端与游戏连接
│   ├── src/
│   │   ├── controllers/        # 面板 API、鉴权和实时通信
│   │   ├── core/               # 单账号 Worker 与任务调度
│   │   ├── runtime/            # 多账号运行时、状态同步和掉线重连
│   │   ├── session/            # 会话宿主、连接接管和本地通信
│   │   ├── services/           # 农场、牧场、好友、活动、商城和登录
│   │   ├── proto/              # Protobuf 消息定义
│   │   ├── gameConfig/         # 作物、道具、等级和图鉴等数据
│   │   └── models/             # 管理员、账号及配置存储
│   └── Dockerfile              # 双服务共用的镜像构建
├── web/                        # Vue 3 Web 面板
│   └── src/
│       ├── components/         # 账号弹窗、微信登录和公共组件
│       ├── router/             # 农场与牧场菜单和路由
│       ├── stores/             # 账号状态、日志和页面数据
│       └── views/              # 各功能页面
├── packages/session-contract/  # 服务间消息、运行路径和进程锁
├── napcat/                     # 可选 Docker 伴生 NapCat 容器与内置 qq-miniapp-openauth 插件
├── tools/                      # 部署管理、Windows 图形化启动器、资源下载和协议分析
│   ├── win-launcher/           # Windows 单文件无黑框图形化启动器源码（WPF + 4 套材质 + 原生通知 + 系统托盘）
│   └── build-win-gui.cjs       # Windows 单文件图形化 Farm-Helper.exe 打包脚本
├── docs/                       # 功能说明、专题文档和脱敏截图
├── docker-compose.yml          # 双服务及可选 napcat profile 部署配置
├── pnpm-workspace.yaml         # 工作区配置
└── package.json                # 构建、测试和打包入口
```

## 版本规则

核心（`core/package.json`）与 Web UI（`web/package.json`）各自独立维护 `version`，统一采用 `YYYYMMDD<小写英文字母>` 格式，其中 `YYYYMMDD` 为**该模块实际修改日期**（而非机械填写发布日期），同一修改日按顺序递增（如 `20261216a`、`20261216b`）。**仅在实际修改了对应模块时才更新该模块版本号**——例如只改前端时只更新 `web/package.json`，只改后端时只更新 `core/package.json`。每次发布前同步核对界面、文档与匿名截图（头像使用 `/icon.png`，账号名称使用「测试」，其余数据随机生成）。GitHub Releases 与 Docker Hub 可继续使用对应发布标签。

### Docker Hub Overview

Docker Hub 的页面正文维护在 [Overview 模板](dockerhub-overview.md)。发布流程在多架构镜像和 `latest` 就绪后填入本次版本号，同步 Overview，并回读公开页面核对。只更新页面文案时，可在 Actions 运行「同步 Docker Hub Overview」，填写当前 `latest` 对应的正式版本。

## 开发与检查

```bash
pnpm build:contract
pnpm -C core test
pnpm typecheck:web
pnpm -C web test
pnpm build
```

开发时可分别运行 `pnpm dev:web` 和 `pnpm dev:core`。本地运行数据默认在 `core/data/`，账号授权及私有日志请勿提交到仓库。

| 常用命令 | 用途 |
| --- | --- |
| `pnpm dev` | 先构建前端，再启动后端开发服务。 |
| `pnpm dev:web` / `pnpm dev:core` | 分别启动 Vite 和后端。仅运行后端且需要由其托管面板时，先运行 `pnpm build:web`。 |
| `pnpm lint` | 检查并自动修复前后端代码风格。 |
| `pnpm -C core typecheck` / `pnpm typecheck:web` | 检查后端和前端的类型。 |
| `pnpm build:web` / `pnpm build:core` | 分别构建网页和后端。 |
| `pnpm -C web build:compressed` / `pnpm -C web build:analyze` | 构建时额外输出预压缩文件或包体分析报告。 |
| `pnpm -C core test` / `pnpm -C web test` | 分别执行后端和前端测试。 |
| `pnpm package:win-gui` | 构建 Windows 单文件无黑框图形化 `Farm-Helper.exe`（输出至 `releases/Farm-Helper.exe`）。 |
| `pnpm package:win-gui:napcat` | 构建携带内置 NapCat 的 Windows 单文件图形化版本，支持免 Docker 的 QQ 扫码登录（输出至 `releases/Farm-Helper.exe`，约 260 MB）。 |
| `pnpm package:release` | 生成各平台的独立可执行文件。 |

### 清理工作区

停服后执行 `clean-for-pack.bat`（Windows）或 `bash clean.sh`（Linux/macOS），清理依赖和构建产物。两者默认保留源码、运行数据、运行目录与历史版本。Windows 显式传入 `--remove-data` 才删除 `core/data`；Linux/macOS 显式传入 `--yes-destroy-workspace` 会删除除 `.git` 之外的整个工作区。

## 更新图鉴数据

更新游戏配置前，可以用本地工具核对候选数据的新增、移除和字段变化。详见[游戏配置校验说明](tools.md#替换前校验)。

农场图鉴使用 [Illustrated.json](../core/src/gameConfig/Illustrated.json) 的果实 ID、分类和排序字段。超变图鉴的等级加成来自 [BuffCfg.json](../core/src/gameConfig/BuffCfg.json) 中的「超变升级」条目。默认客户端配置版本已更新至 `1.19.0.2_20261228`，相关配置与贴图更新方法见[工具说明](tools.md)。

| 配置字段 | 含义 |
| --- | --- |
| `Illustrated.json` 的 `param`、`type`、`illustrated_type`、`sort` | 依次用于匹配果实 ID、区分果实分类、区分图鉴类型和控制展示顺序。 |
| `BuffCfg.json` 的 `source_type`、`source_param` | 加成来源和生效等级。 |
| `BuffCfg.json` 的 `attr_id`、`attr_value` | 加成属性和值。数值大于 10 时按千分值显示概率，例如 100 显示为 10%；其余值按数量显示。 |


## 运行基线与共享契约

最低版本规则集中在 packages/session-contract/runtime.cjs，TypeScript 导出与未构建的管理工具共用此入口。后端、会话宿主及打包工具在打开数据前校验版本。四个工作区包的 engines 与该规则有一致性测试；Turbo 缓存也包含该文件。

源码入口与 IPC 接口继续分工，会话协议无需因运行时升级而更改。在线旧宿主仍按已有维护提示处理，后续启动的服务执行新版本检查。

## 使用许可

本项目自有代码适用根目录 [LICENSE](../LICENSE) 中的《经典农场助手（Farm-Helper）非商业使用许可》，仅允许为个人非商业目的或向本仓库提交 Pull Request 而查看、下载、Fork 与修改。
