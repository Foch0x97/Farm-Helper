# 经典农场助手

在自己的服务器上运行农场、牧场与餐厅三空间管理面板——**独有餐厅「创意工坊」全服装修方案共享与 2.5D 可视化房间布置**。全新光学液态玻璃界面与三层信息架构，顶部支持「农场 / 牧场 / 餐厅」三空间瞬切与活动独立分流，内置完整餐厅独立仓库/经营/研发/员工/极速偷师/自动研发顺序/18 项自动化与离线「餐厅图鉴」，一个面板管理多个游戏账号（支持普通用户独立管理本人账号与管理员全局受保护 GID 名单），自由编排 6 大首页模块，分别配置农场、牧场和餐厅三列 Bento 策略（含三空间自动化一键总开关与偷菜作物黑/白名单双模式），支持每日零点错峰启动、精细化宠物旅行自动出发、大小号联动、运行监控、富文本卡片与收支流水多渠道通知（含官方 QQ 机器人）、以及可选 Docker 伴生 NapCat 容器实现 QQ 扫码登录。牧场提供独立「闪耀装扮」与「牧场活动」入口、闪耀培育/色系成色展示与五色图鉴，农场支持理论时均预估与按预算自动购买稀有种子。

**当前正式版 [{{VERSION}}](https://github.com/Foch0x97/Farm-Helper/releases/tag/{{VERSION}})** · Linux AMD64（x86-64）和 ARM64 · Docker Compose v2 · 默认端口 `3007`

## 核心亮点：餐厅「创意工坊」

- **全服装修方案共享与精选库**：真实 2.5D 家具与地毯精灵预览，支持按综合人气、收藏数、使用人数、装修分、送菜速度及尺寸/标签筛选。
- **2.5D 房间布置正式版**：浏览与编辑模式分离（点家具查看属性并原地升级），支持拖拽、四向旋转、换肤、双规则动线体检防堵门，保存即可署名投稿、发布修订版或随时撤回。

## 快速部署

在部署目录下载本版的 [docker-compose.yml](https://raw.githubusercontent.com/Foch0x97/Farm-Helper/{{VERSION}}/docker-compose.yml)，然后运行：

```bash
docker compose pull
docker compose up -d --no-build
docker compose ps
```

等面板和会话宿主都就绪后，访问 `http://服务器IP:3007`。如需启用内置伴生 NapCat 容器支持 QQ 扫码，可附加 `--profile napcat` 参数启动。群晖可在 Container Manager 的「项目」中导入同一份 Compose 文件。首次使用的管理员设置和账号登录方式见[部署指南](https://github.com/Foch0x97/Farm-Helper/blob/{{VERSION}}/docs/deployment.md#首次使用)。

## 镜像标签

| 标签 | 用途 |
| --- | --- |
| `foch0x97/farm-helper:latest` | Docker Hub 默认镜像，重新拉取时获取最新正式版 |
| `foch0x97/farm-helper:{{VERSION}}` | Docker Hub 固定版本标签，便于重复部署 |
| `ghcr.io/foch0x97/farm-helper:latest` | GitHub Container Registry 官方同步镜像，可通过 `.env` 设置 `FARM_IMAGE` 切换 |

如需固定版本，在 Compose 同目录的 `.env` 中加入 `FARM_IMAGE=foch0x97/farm-helper:{{VERSION}}`。两个服务共用该镜像。其他平台的独立文件在 [GitHub Releases](https://github.com/Foch0x97/Farm-Helper/releases) 下载。

## 配置与更新

- `PORT` 修改宿主机访问端口，默认 `3007`。容器内部端口保持 `3007`。
- `TZ` 设置两个容器的时区，默认 `Asia/Shanghai`。其他参数见[环境变量示例](https://github.com/Foch0x97/Farm-Helper/blob/{{VERSION}}/.env.example)。
- 升级前备份数据，在原 Compose 项目目录拉取镜像并重建服务。沿用现有挂载，保留面板数据、运行目录及日志。具体步骤见[部署与升级](https://github.com/Foch0x97/Farm-Helper/blob/{{VERSION}}/docs/deployment.md#docker-更新与镜像迁移)。

## 项目链接

[GitHub 项目](https://github.com/Foch0x97/Farm-Helper) · [功能与截图](https://github.com/Foch0x97/Farm-Helper/blob/{{VERSION}}/docs/features.md) · [更新日志](https://github.com/Foch0x97/Farm-Helper/blob/{{VERSION}}/CHANGELOG.md) · [使用许可](https://github.com/Foch0x97/Farm-Helper/blob/{{VERSION}}/LICENSE) · [反馈问题](https://github.com/Foch0x97/Farm-Helper/issues)

> 非官方工具，自有代码适用[非商业使用许可](https://github.com/Foch0x97/Farm-Helper/blob/{{VERSION}}/LICENSE)，仅供个人非商业学习与研究。未经书面许可，禁止商业使用、收费代挂/托管、并入其他项目或另行分发源码、安装包及容器镜像。请遵守游戏服务条款并自行承担使用风险。
