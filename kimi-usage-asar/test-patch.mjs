import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sha256hex, parseHeader, computeIntegrity, NEW_FN, OLD_FN, asarPath, backupPaths } from './patch-lib.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kts-asar-test-'));

try {
  const asarCopy = path.join(tmp, 'app.asar');
  const pristine = fs.existsSync(backupPaths().file) ? backupPaths().file : asarPath();
  fs.copyFileSync(pristine, asarCopy);
  const origHash = sha256hex(fs.readFileSync(asarCopy));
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
    if (s.includes(NEW_FN)) { target = { name, entry: e, content: s }; break; }
  }
  assert.ok(target, '应找到含 NEW_FN 的模块');
  assert.ok(!target.content.includes(OLD_FN), '不应残留旧函数');
  assert.equal(target.content.split(NEW_FN).length - 1, 1, 'NEW_FN 应恰好出现一次');
  const fileBuf = patched.subarray(base + Number(target.entry.offset), base + Number(target.entry.offset) + target.entry.size);
  const calc = computeIntegrity(fileBuf, target.entry.integrity.blockSize);
  assert.equal(target.entry.integrity.hash, calc.hash, 'integrity.hash 应更新为新内容哈希');
  assert.deepEqual(target.entry.integrity.blocks, calc.blocks, 'integrity.blocks 应更新');
  new vm.Script(target.content, { filename: target.name });
  console.log('PASS 1: apply 成功，文件大小不变，integrity 更新正确，模块语法编译通过');

  execFileSync(process.execPath, [path.join(root, 'apply.mjs')], { env, stdio: 'pipe' });
  assert.equal(sha256hex(fs.readFileSync(asarCopy)), sha256hex(patched), '重复 apply 应幂等');
  console.log('PASS 2: 重复 apply 幂等');

  const fn = new Function('e', 'return (' + NEW_FN + '(e))');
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

  console.log('\n全部测试通过。');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
