# 给 AI 助手的适配说明（Kimi Code 更新后补丁失效怎么办）

你正在帮用户处理 Kimi Code 自动更新后 `kimi-usage-asar` 补丁打不上的情况。
本说明只讲"如何适配新版"，不改 Kimi Code 其他任何地方。

## 先做这一步：直接重跑安装

Kimi Code 更新会覆盖 `resources/app.asar` 和 `resources/desktop-dist/boot.js`，补丁会失效。
先在 `kimi-usage-asar/` 目录运行：

    node apply.mjs

- 如果输出"已打补丁"：说明新版函数名/文件名变化已被脚本的通用结构兜底自动处理，完成。
  接着运行 `node status.mjs` 确认，再运行 `kimi-usage-ui/node apply.mjs` 恢复前端补丁。
- 如果输出"未找到可识别的 usage 解析函数，当前 Kimi Code 版本可能不兼容，未做任何修改"：
  脚本已安全拒绝，继续下面的适配步骤。

## 原理（为什么能打补丁）

Kimi Code 解析模型返回的 usage 时有一个函数（旧版叫 `x6e`，2026-12-28 更新后叫 `I8e`，
位于 `app.asar` 内 `out/controller-*.cjs`），原版代码是：

    function NAME(e){if(e==null)return;let t=e.prompt_tokens??0,n=e.cached_tokens??e.prompt_tokens_details?.cached_tokens,r=e.prompt_tokens_details?.cache_write_tokens??0;return{inputOther:t-(n??0)-r,output:e.completion_tokens??0,inputCacheRead:n,inputCacheCreation:r,raw:e}}

问题：magpie 等网关返回的 usage 顶层 `cached_tokens` 是 0，真实缓存命中在
`prompt_tokens_details.cached_tokens` / `prompt_cache_hit_tokens`，原版先读顶层 0 就停住了。

补丁做法：**等长替换**这个函数（新旧文本字符数必须完全相同，文件大小和 offset 不变），
同时更新该文件在 asar header 里的 integrity hash/blocks。脚本会校验长度和 integrity，
任何不满足就拒绝写入，所以不会把软件改坏。

脚本还带一层"通用结构兜底"：即使函数名、文件名都变了，只要函数体里还有
`e.cached_tokens??e.prompt_tokens_details?.cached_tokens` 这种写法，就会自动等长换序为
`e.prompt_tokens_details?.cached_tokens??e.cached_tokens`（details 优先）。

## 适配步骤（仅当 apply.mjs 报"未找到可识别的 usage 解析函数"）

### 1. 找到新版 usage 解析函数

在 `kimi-usage-asar/` 目录运行（只读，不修改文件；如果 Kimi Code 不在 `D:/Kimi Code`，
把路径换成实际安装目录，或先设环境变量 `KIMI_DESKTOP_ASAR`）：

    node -e "
    const fs=require('fs');
    const buf=fs.readFileSync('D:/Kimi Code/resources/app.asar');
    const headerSize=buf.readUInt32LE(12);
    const header=JSON.parse(buf.subarray(16,16+headerSize).toString('utf8'));
    const base=16+headerSize+((4-(headerSize%4))%4);
    const out=header.files.out.files;
    for(const name of Object.keys(out)){
      const e=out[name];
      if(!e||e.files||!e.size||!/\.cjs$/.test(name)) continue;
      const s=buf.subarray(base+Number(e.offset),base+Number(e.offset)+e.size).toString('utf8');
      if(s.includes('inputCacheRead')&&s.includes('cache_write_tokens')){
        const i=s.indexOf('cache_write_tokens');
        console.log('FILE:',name);
        console.log(s.slice(Math.max(0,i-300), i+300));
      }
    }
    "

输出里应该能看到类似 `function XXX(e){...inputCacheRead...}` 的完整函数文本，
这就是新的 usage 解析函数（名字可能变，函数体通常和上面一样）。

### 2. 更新 patch-lib.mjs

打开 `kimi-usage-asar/patch-lib.mjs`：

- 如果新函数体与旧版只差函数名：
  - 把 `OLD_FN` 换成新函数原文（整串 `function XXX(e){...}`）；
  - 把 `NEW_FN` 里的函数名也换成同一个 `XXX`（保持等长：新旧两串字符数必须完全一致，
    可以用 `node -e "import('./patch-lib.mjs').then(m=>console.log(m.OLD_FN.length,m.NEW_FN.length))"` 核对）；
  - 旧版那对保留在 `LEGACY_OLD_FN` / `LEGACY_NEW_FN`，新版对加入 `FN_PAIRS`：
        export const FN_PAIRS = [
          { oldFn: OLD_FN, newFn: NEW_FN },
          { oldFn: LEGACY_OLD_FN, newFn: LEGACY_NEW_FN },
        ];
- 如果函数体本身也变了（不只是名字）：需要基于新函数体重新构造等长的 NEW_FN，
  保证语义是"优先读 `prompt_tokens_details.cached_tokens`，其次 `prompt_cache_hit_tokens`，
  最后才 `cached_tokens`，并正确计算 inputOther/inputCacheRead/inputCacheCreation/output"。
  构造不出来就停下来告诉用户"当前版本暂不兼容"，不要手改 app.asar。

### 3. 验证并应用

在 `kimi-usage-asar/` 目录依次运行：

    node test-patch.mjs     # 5 组测试必须全部 PASS（apply/幂等/5种语义/还原/通用兜底）
    node apply.mjs          # 看到"已打补丁"
    node status.mjs         # 看到"补丁状态: 已打补丁"

然后在 `kimi-usage-ui/` 目录运行：

    node apply.mjs          # 恢复前端显示补丁（boot.js 被更新覆盖后需要重打）

最后让用户重启 Kimi Code，发一条消息确认：回复底部胶囊/状态条正常、缓存命中不再是 0%。

## 安全边界

- 只允许改 `kimi-usage-asar/patch-lib.mjs`（以及 `test-patch.mjs` 里对应的测试），
  不要手改 `app.asar` 或 `boot.js` 的二进制内容。
- 所有替换由脚本做，等长校验和 integrity 校验不通过会自动拒绝写入。
- 原版备份在 `%USERPROFILE%\.kimi-code\kimi-usage-ui-backup\`：
  `app.asar` 是当前版本原版，`app.asar.bak-<哈希前8位>` 是历史版本原版。
- 不要删除备份；不要改用户的 `config.toml`；不要卸载/重装 Kimi Code。
- 前端补丁 `kimi-usage-ui` 只是往 `boot.js` 末尾追加脚本，Kimi Code 更新后一般直接重跑
  `apply.mjs` 即可；如果界面结构大改导致胶囊/状态条不显示，再单独排查，不要动 `app.asar`。
