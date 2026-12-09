# diantao-scripts

基于 [Pilotlight](https://github.com/aidevjoe/pilotlight) 自动化平台的点淘元宝任务脚本（`diantao.yuanbao-suite`），支持 **Android 与 iOS 双端**，全程纯 OCR 识别，内置拟人化随机滑动与滑块验证码自动停手保护。

## 前提条件

使用本脚本前，请先确认已完成以下准备：

1. **已部署并运行 [Pilotlight](https://github.com/aidevjoe/pilotlight)** 控制面。
2. **目标设备已连接就绪**：在 Pilotlight 中添加并连接 Android 或 iOS 设备。
3. **OCR 已配置可用**：本脚本全程依赖纯 OCR 识别（不依赖控件树），请在 Pilotlight 设置中先配通端侧 OCR 或 OCR API。
4. **已安装并登录点淘**：目标设备已安装点淘（`com.taobao.live`）且账号处于已登录状态。

## 支持内容

### 活动入口（7 个）

| 入口 | 说明 | 默认启用 |
| --- | --- | --- |
| 签到赢元宝（`sign-in-tasks`） | 签到页任务卡与页内浏览 | 是 |
| 睡觉赚元宝（`sleep-tasks`） | 睡觉页气泡任务与底部浏览 | 否 |
| 打工赚元宝（`work-tasks`） | 商城体力卡、底部浏览与「得体力」面板 | 否 |
| 领元宝兑权益（`rights-tasks`） | 「快速领」Tab 任务与底部浏览 | 否 |
| 看短剧赚元宝（`drama-tasks`） | 短剧页「赚元宝」面板任务 | 否 |
| 走路赚元宝（`walk-tasks`） | 主页浏览与「赚步数」面板任务 | 否 |
| 摇一摇赚元宝（`shake-tasks`） | 主页浏览与「赚次数」面板任务 | 否 |

### 自动执行的任务类型（8 类）

看视频（`video`）、看直播（`live`）、滑动浏览（`browse`）、查看优惠宝贝（`browse-detail`）、收集花朵（`flower`）、搜索并收集花朵（`search-flower`）、搜索并浏览（`search-browse`）、元宝商城体力卡（`mall-energy`）。

## 如何在 Pilotlight 中安装与运行

### 第一步：安装脚本（任选一种）

#### 方式一：直接粘贴 GitHub 仓库链接订阅（推荐）

免本地构建，自动校验 SHA-256，后续发版支持在控制台**一键升级**并保留已有开关配置：

1. 打开 Pilotlight 控制台，进入 **自动化 → 脚本市场 → 添加市场源**。
2. 类型选择 **GitHub 仓库 / HTTPS 索引**，直接粘贴本仓库的 GitHub 链接（`https://github.com/aidevjoe/diantao-scripts`），Pilotlight 会自动探测最新 Release 中的 `index.json`。
3. 在脚本市场中找到 **点淘 · 元宝任务套件**，点击 **安装**。

> 也支持直接填写 Release 的 `index.json` 地址（`https://github.com/aidevjoe/diantao-scripts/releases/latest/download/index.json`）。

#### 方式二：从 GitHub Releases 下载 ZIP 上传安装

前往本仓库的 **Releases** 页面下载最新版本的 `diantao.yuanbao-suite-<version>.zip`，在 Pilotlight 控制台的脚本管理页面直接上传安装。

#### 方式三：本地构建与本地市场源（开发者）

需要 **Node.js >= 22**：

```bash
npm install
npm run build
```

构建完成后，在 **自动化 → 脚本市场 → 添加市场源** 中选择 **本地目录路径**，填写本仓库根目录（Pilotlight 会自动识别 `dist/index.json`）后安装。

### 第二步：配置并运行

1. 在 Pilotlight 中打开 **点淘 · 元宝任务套件**，按需勾选要执行的活动入口（默认仅启用「签到赢元宝」，其余 6 个按需开启）。
2. 选择目标设备立即运行，或加入任务队列执行。
3. **每日自动运行（推荐）**：可在 Pilotlight 的 **定时计划** 中配置每日定时执行（支持随机时间抖动与多设备错峰），并搭配 **消息推送** 接收异常或人工介入提醒。

## 运行参数

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `dryRun` | `boolean` | `false` | 演练模式：只识别并输出决策日志，不执行点击、滑动或写入记录 |
| `maxRounds` | `integer` | `4` | 归位到目标活动页的最大重试轮次（1–6） |

## 注意事项

- **首次运行建议先开 `dryRun`**：先开启演练模式确认 OCR 识别与页面归位正常，再关闭演练模式正式执行。
- **风控与人工介入**：遇到滑块验证码时脚本会自动停手，不会尝试自动破解；需跳转外部 App、下单或互动游戏类任务会自动跳过。
- **按需勾选入口**：除「签到赢元宝」外其余 6 个入口默认关闭，避免单次队列跑太久，可根据需要自行开启。

## 本地开发与调试（可选）

```bash
npm test          # 运行离线回归测试
npm run check     # manifest 校验 + 类型检查 + 测试 + 打包
npm run dev:push -- scripts/diantao-yuanbao-suite --device android:<device> --dry-run
```

## 免责声明

本项目仅供学习与自动化测试交流使用，请遵守目标应用的用户协议与相关法律法规。使用本脚本产生的任何后果由使用者自行承担。
