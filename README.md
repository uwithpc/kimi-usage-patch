# Kimi Code 用量统计与缓存命中补丁

给 Kimi Code 桌面版（Windows）加上 DeepSeek Harness 风格的用量显示。

全部是本地 Node.js 脚本：不联网、不收集数据、不装插件、不占后台进程、不花模型 token，自动备份原版，可一键还原。

## 两个工具

| 目录 | 作用 | 改动文件 |
|---|---|---|
| `kimi-usage-asar/` | 后端补丁：修正 usage 解析，正确读取 `prompt_tokens_details.cached_tokens` / `prompt_cache_hit_tokens`，缓存命中不再显示 0% | `resources/app.asar` 内 `out/controller-DQDhrkx_.cjs` 的 `x6e` 函数（等长替换，文件大小不变） |
| `kimi-usage-ui/` | 前端补丁：回复底部用量胶囊 + 输入框下方状态条 + 详情弹窗 | `resources/desktop-dist/boot.js`（追加带标记块的脚本，可完整移除） |

界面效果（`kimi-usage-ui`）：

- 每条助手回复底部一个小灰字胶囊：`⏱ 用量 xx tok · 用时 xx · 命中 xx.xx% · 时间`，点开是"本轮性能与用量概况"（总用时、输出速度、总消耗、输入命中、未缓存输入、缓存读取、输出）。
- 输入框正下方常驻状态条：轮/步/速度、总 token/缓存命中、上下文占比，分别点开"会话统计""Token 用量""上下文占用"三个弹窗。
- 命中率保留两位小数显示。

两个补丁互补：`kimi-usage-asar` 修数据，`kimi-usage-ui` 把数据画到界面上。只装 ui 时命中率仍会显示 0%；只装 asar 时数据正确但界面没有展示位置。也可以单独安装或还原。

## 系统要求

- Windows，已安装 Kimi Code 桌面版
- Node.js（终端能运行 `node --version` 即可；没有的话去 https://nodejs.org 装 LTS 版）

## 安装

1. 下载本仓库（点 Code → Download ZIP，或 `git clone`）；也可以到 Releases 页面下载打包好的 `kimi-usage-asar.zip`。
2. **完全退出 Kimi Code**（右下角托盘图标也要退出，确保任务管理器里没有 Kimi Code 进程）。
3. 打开终端，进入 `kimi-usage-asar` 文件夹，运行：

   ```bash
   node apply.mjs
   ```

   看到"已打补丁"即成功。

4. 进入 `kimi-usage-ui` 文件夹，运行：

   ```bash
   node apply.mjs
   ```

   看到"已打补丁"和"写入后 SHA256"即成功。

5. 重新启动 Kimi Code，随便发一条消息验证：
   - 回复底部出现用量胶囊，输入框下方出现状态条；
   - 点开胶囊/状态条能看到详情；
   - 缓存命中不再是 0%。

两个补丁的脚本都会自动查找 Kimi Code 安装目录（默认 `D:\Kimi Code`，也会找 `C/D/E/F:\Kimi Code`、`Program Files\Kimi Code`、`%LOCALAPPDATA%\Programs\Kimi Code` 等）。原版会自动备份到 `%USERPROFILE%\.kimi-code\kimi-usage-ui-backup\`。

### 安装目录不在默认位置

先找到有 `Kimi Code.exe` 的安装目录，设置环境变量后再运行（把路径换成实际路径）：

```bat
:: kimi-usage-asar（cmd）
set KIMI_DESKTOP_ASAR=C:\你的路径\Kimi Code\resources\app.asar
node apply.mjs

:: kimi-usage-ui（cmd）
set KIMI_DESKTOP_DIST=C:\你的路径\Kimi Code\resources\desktop-dist
node apply.mjs
```

PowerShell 用 `$env:KIMI_DESKTOP_ASAR='...'` / `$env:KIMI_DESKTOP_DIST='...'`。

## 还原

在对应文件夹运行：

```bash
node restore.mjs
```

会从备份还原原版，SHA256 与原版完全一致。只想撤销其中一个补丁，只在该文件夹运行即可。

## 其他命令

- `node status.mjs` —— 查看当前是原版还是已打补丁
- `node test-patch.mjs` —— 在临时副本上自检（不影响真实文件）

## Kimi Code 更新后

Kimi Code 自动更新会覆盖 `app.asar` 和 `boot.js`，补丁会失效。更新后在两个文件夹各重新运行一次 `node apply.mjs` 即可（脚本自带通用结构兜底，多数更新会自动适配）。如果仍提示"未找到可识别的 usage 解析函数"并拒绝修改，请阅读 `给AI的适配说明.md`，让你的 AI 助手按它适配新版。

## 兼容性与注意事项

- 只在 Windows + 当前版本 Kimi Code 上测试过；其他版本可能不兼容。
- 缓存命中 0% 的问题只影响接 magpie 网关的 WorkBuddy / DeepSeek 渠道；用其他渠道时 `kimi-usage-asar` 无害但可能看不到变化。
- 补丁修改的是 Kimi Code 安装目录下的文件，请自行评估风险；用 `restore.mjs` 可随时还原。
- 备份在 `%USERPROFILE%\.kimi-code\kimi-usage-ui-backup\`，不要删除。

## 让 AI 帮你安装

把本仓库/压缩包解压后，对 Kimi Code 或其他 AI 助手说：

> 请阅读 `给AI的安装说明.md`，按步骤帮我安装 Kimi Code 用量与缓存补丁。

## 文档

- `使用说明.txt` —— 详细安装/还原/常见问题
- `给AI的安装说明.md` —— 给 AI 助手的安装指引
- `给AI的适配说明.md` —— Kimi Code 更新后补丁打不上时，让 AI 按它适配新版
- `更新日志.txt` —— 全部版本迭代记录

## License

MIT，见 `LICENSE`。
