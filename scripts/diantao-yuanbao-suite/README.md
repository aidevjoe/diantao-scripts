# 点淘 · 元宝任务套件（`diantao.yuanbao-suite`）

基于 [Pilotlight](https://github.com/aidevjoe/pilotlight) 的点淘任务脚本包，覆盖 7 个元宝活动页面（签到赢元宝、睡觉赚元宝、打工赚元宝、领元宝兑权益、看短剧赚元宝、走路赚元宝、摇一摇赚元宝），支持 Android 与 iOS 双端运行。

## 前提条件与权限

- **运行平台**：已部署并运行 [Pilotlight](https://github.com/aidevjoe/pilotlight)，且设备与 OCR 已配置就绪
- **目标应用**：点淘（Android / iOS 共用 `com.taobao.live`，需已登录）
- **所需权限**：`device.read`、`device.input`、`ocr.read`、`kv.rw`
- **触发模式**：`queue`（单次超时上限 1 小时）

## 在 Pilotlight 中安装与运行

1. **GitHub 链接订阅（推荐）**：在 Pilotlight 控制台进入 **自动化 → 脚本市场 → 添加市场源**，选择 `GitHub 仓库 / HTTPS 索引`，直接粘贴仓库 GitHub 链接（会自动探测最新 Release 中的 `index.json`），搜索安装（支持后续一键升级）。
2. **ZIP / 本地源**：从仓库 Releases 下载 `diantao.yuanbao-suite-<version>.zip` 上传安装，或在仓库根目录执行 `npm run build` 后通过本地市场源安装。
3. **运行**：勾选需要执行的活动入口（默认仅开启「签到赢元宝」），选择设备运行或加入定时计划（首次建议先开启 `dryRun` 演练）。

## 参数说明

| 参数 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `dryRun` | `boolean` | `false` | 演练模式：只识别与记录决策，不点击、不滑动、不写 KV |
| `maxRounds` | `integer` | `4` | 归位活动页的最大重试轮次（1–6） |

## 常用开发命令

```bash
npm test          # 运行离线回归测试
npm run check     # manifest 校验 + 类型检查 + 测试 + 打包
npm run dev:run -- scripts/diantao-yuanbao-suite --entry signInTasks \
  --texts "签到赢元宝,看视频60秒（0/10）,去完成,已发放,恭喜完成任务" \
  --params '{"dryRun":true,"taskKinds":["video"]}'
```
