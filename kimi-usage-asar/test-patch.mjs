import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sha256hex, parseHeader, computeIntegrity, NEW_FN, OLD_FN, FN_PAIRS, genericSwap, asarPath, backupPaths, findTarget, restorePatch } from './patch-lib.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kts-asar-test-'));

try {
  const asarCopy = path.join(tmp, 'app.asar');
  // 以当前安装的 app.asar 为准（已打补丁则先反向还原出原版副本），不依赖可能过期的旧备份
  const curBuf = fs.readFileSync(asarPath());
  const curFound = findTarget(curBuf);
  if (curFound.state === 'patched') {
    restorePatch(curBuf);
    fs.writeFileSync(asarCopy, curBuf);
  } else if (curFound.state === 'original') {
    fs.writeFileSync(asarCopy, curBuf);
  } else {
    const b = backupPaths().file;
    if (!fs.existsSync(b)) throw new Error('当前 asar 无法识别且无备份，无法测试');
    fs.copyFileSync(b, asarCopy);
  }
  const origHash = sha256hex(fs.readFileSync(asarCopy));
  const pair = findTarget(fs.readFileSync(asarCopy)).pair;
  for (const p of FN_PAIRS) assert.equal(p.oldFn.length, p.newFn.length, '新旧特征串必须等长');
  const env = { ...process.env, KIMI_DESKTOP_ASAR: asarCopy, KIMI_USAGE_ASAR_BACKUP: path.join(tmp, 'backup') };

  execFileSync(process.execPath, [path.join(root, 'apply.mjs')], { env, stdio: 'pipe' });
  const patched = fs.readFileSync(asarCopy);
  assert.equal(patched.length, fs.statSync(asarCopy).size);
  const { header, base } = parseHeader(patched);
  const out = header.files.out.files;
  let target = null;
  for (const name of Object.keys(out)) {
    const e = out[name];
    if (!e || e.files || !e.size || !/\.cjs$/.test(name)) continue;
    const s = patched.subarray(base + Number(e.offset), base + Number(e.offset) + e.size).toString('utf8');
    if (s.includes(pair.newFn)) { target = { name, entry: e, content: s }; break; }
  }
  assert.ok(target, '应找到含 NEW_FN 的模块');
  assert.ok(!target.content.includes(pair.oldFn), '不应残留旧函数');
  assert.equal(target.content.split(pair.newFn).length - 1, 1, 'NEW_FN 应恰好出现一次');
  const fileBuf = patched.subarray(base + Number(target.entry.offset), base + Number(target.entry.offset) + target.entry.size);
  const calc = computeIntegrity(fileBuf, target.entry.integrity.blockSize);
  assert.equal(target.entry.integrity.hash, calc.hash, 'integrity.hash 应更新为新内容哈希');
  assert.deepEqual(target.entry.integrity.blocks, calc.blocks, 'integrity.blocks 应更新');
  new vm.Script(target.content, { filename: target.name });
  console.log('PASS 1: apply 成功，文件大小不变，integrity 更新正确，模块语法编译通过');

  execFileSync(process.execPath, [path.join(root, 'apply.mjs')], { env, stdio: 'pipe' });
  assert.equal(sha256hex(fs.readFileSync(asarCopy)), sha256hex(patched), '重复 apply 应幂等');
  console.log('PASS 2: 重复 apply 幂等');

  const fn = new Function('e', 'return (' + pair.newFn + '(e))');
  assert.deepEqual(fn({ prompt_tokens: 1219, completion_tokens: 1, cached_tokens: 0, prompt_cache_hit_tokens: 1024, prompt_tokens_details: { cached_tokens: 1024 } }),
    { inputOther: 195, output: 1, inputCacheRead: 1024, inputCacheCreation: 0, raw: { prompt_tokens: 1219, completion_tokens: 1, cached_tokens: 0, prompt_cache_hit_tokens: 1024, prompt_tokens_details: { cached_tokens: 1024 } } });
  assert.deepEqual(fn({ prompt_tokens: 119460, completion_tokens: 801, prompt_cache_hit_tokens: 119296 }),
    { inputOther: 164, output: 801, inputCacheRead: 119296, inputCacheCreation: 0, raw: { prompt_tokens: 119460, completion_tokens: 801, prompt_cache_hit_tokens: 119296 } });
  assert.deepEqual(fn({ prompt_tokens: 1000, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 800, cache_write_tokens: 50 } }),
    { inputOther: 150, output: 10, inputCacheRead: 800, inputCacheCreation: 50, raw: { prompt_tokens: 1000, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 800, cache_write_tokens: 50 } } });
  assert.deepEqual(fn({ prompt_tokens: 1000, completion_tokens: 10, cached_tokens: 600 }),
    { inputOther: 400, output: 10, inputCacheRead: 600, inputCacheCreation: 0, raw: { prompt_tokens: 1000, completion_tokens: 10, cached_tokens: 600 } });
  assert.equal(fn(null), undefined);
  console.log('PASS 3: magpie / WorkBuddy / OpenAI / Moonshot / null 五种 usage 解析语义正确');

  execFileSync(process.execPath, [path.join(root, 'restore.mjs')], { env, stdio: 'pipe' });
  assert.equal(sha256hex(fs.readFileSync(asarCopy)), origHash, 'restore 后 SHA256 必须与原版完全一致');
  execFileSync(process.execPath, [path.join(root, 'restore.mjs')], { env, stdio: 'pipe' });
  assert.equal(sha256hex(fs.readFileSync(asarCopy)), origHash, '重复 restore 应幂等');
  console.log('PASS 4: restore 后 SHA256 与原版 100% 一致，重复 restore 幂等');

  // PASS 5: 通用结构兜底（函数名/文件名变化后仍可等长换序）
  const fakeOld = 'function Z9q(e){let n=e.cached_tokens??e.prompt_tokens_details?.cached_tokens;return n}';
  const fakeNew = genericSwap(fakeOld, true);
  assert.ok(fakeNew && fakeNew.includes('e.prompt_tokens_details?.cached_tokens??e.cached_tokens'), '通用兜底应换序为 details 优先');
  assert.equal(fakeNew.length, fakeOld.length, '通用兜底必须等长');
  assert.equal(genericSwap(fakeNew, false), fakeOld, '通用兜底应可逆');
  assert.equal(genericSwap('no match here', true), null, '无匹配时返回 null');
  console.log('PASS 5: 通用结构兜底（函数名变化时 details 优先换序）等长且可逆');

  console.log('\n全部测试通过。');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
