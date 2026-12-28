# 给 AI 助手的安装说明：Kimi Code 用量统计与缓存命中补丁

你正在帮用户给 Windows 上的 Kimi Code 安装两个本地补丁（当前目录里有 `kimi-usage-asar` 和
`kimi-usage-ui` 两个文件夹）：

- `kimi-usage-asar`：修改 `resources/app.asar` 内的一个 usage 解析函数（等长替换），
  让 WorkBuddy / DeepSeek 渠道的"缓存命中"正确显示（不再一直是 0%）。
- `kimi-usage-ui`：在 `resources/desktop-dist/boot.js` 末尾追加一段脚本（有标记块、可完整移除），
  在界面上显示回复底部用量胶囊、输入框下方状态条和三个详情弹窗。

两个补丁都不改任何配置、不联网、不收集数据、不装插件、不占后台进程。

## 环境要求
- Windows，已安装 Kimi Code
- Node.js（终端能运行 `node --version` 即可；没有的话先让用户安装 Node.js LTS）

## 步骤
1. 确认当前目录里有 `kimi-usage-asar/` 和 `kimi-usage-ui/` 两个文件夹，每个文件夹里都有
   `apply.mjs`、`restore.mjs`、`status.mjs`、`patch-lib.mjs`、`test-patch.mjs`。
2. 请用户完全退出 Kimi Code（包括托盘图标）。可以用 `tasklist | findstr "Kimi Code"` 检查，
   仍有进程就请用户自己退出，不要强杀正在工作的会话。
3. 安装后端补丁：在 `kimi-usage-asar/` 里运行 `node apply.mjs`。
   - 成功输出包含"已打补丁"和"原版备份"。
   - 如果提示"未找到 app.asar"：让用户找到有 `Kimi Code.exe` 的安装目录，然后设置环境变量再运行
     （把路径换成实际路径）：
     - cmd：`set KIMI_DESKTOP_ASAR=安装目录\resources\app.asar` 然后 `node apply.mjs`
     - PowerShell：`$env:KIMI_DESKTOP_ASAR='安装目录\resources\app.asar'` 然后 `node apply.mjs`
   - 如果提示"未找到可识别的 usage 解析函数"：先阅读同目录的 给AI的适配说明.md，
     按步骤适配新版后重试；适配不了就告诉用户当前版本暂不支持，跳过此补丁。
4. 安装前端补丁：在 `kimi-usage-ui/` 里运行 `node apply.mjs`。
   - 成功输出包含"已打补丁"和"写入后 SHA256"。
   - 如果提示"找不到目标文件"：让用户找到有 `Kimi Code.exe` 的安装目录，然后设置环境变量再运行：
     - cmd：`set KIMI_DESKTOP_DIST=安装目录\resources\desktop-dist` 然后 `node apply.mjs`
     - PowerShell：`$env:KIMI_DESKTOP_DIST='安装目录\resources\desktop-dist'` 然后 `node apply.mjs`
5. 分别运行 `node status.mjs`，确认两个文件夹都输出"补丁状态: 已打补丁"。
6. 请用户重新启动 Kimi Code，随便发一条消息，验证：
   - 回复底部出现用量胶囊，输入框下方出现状态条，点开有详情；
   - 缓存命中不再是 0%（例如 99.87%）。
7. 如果 Kimi Code 出现异常或用户想撤销：在对应文件夹运行 `node restore.mjs` 还原原版。

## 注意
- 原版备份在 `%USERPROFILE%\.kimi-code\kimi-usage-ui-backup\`（`app.asar` 和 `boot.js`），不要删除。
- 如果提示写入失败：请用户完全退出 Kimi Code 后重试；如果 Kimi Code 装在
  `C:\Program Files` 下，需要用管理员权限打开终端。
- Kimi Code 自动更新会覆盖 app.asar 和 boot.js，更新后重新运行两个 `node apply.mjs` 即可。
- 可以分别在两个文件夹运行 `node test-patch.mjs` 自检（在临时副本上测试，不影响真实文件）。
- 只允许改动 `resources/app.asar` 和 `resources/desktop-dist/boot.js`；不要改用户的 `config.toml`，
  不要卸载或重装 Kimi Code。
- 详细版本历史见 `更新日志.txt`。

## 给用户的完成回复模板
- 已完成：Kimi Code 用量与缓存补丁已安装（已备份原版）。
- 验证方式：重启 Kimi Code 后发一条消息，看回复底部胶囊/输入框下方状态条是否出现，
  以及"缓存命中"是否不再是 0%。
- 异常处理：在对应文件夹运行 `node restore.mjs` 可还原原版。
