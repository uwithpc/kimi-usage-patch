import fs from 'node:fs';
import { asarPath, ensureBackup, applyPatch, findTarget, sha256hex } from './patch-lib.mjs';

const file = asarPath();
if (!fs.existsSync(file)) {
  console.error('未找到 app.asar: ' + file);
  process.exit(1);
}
const buf = fs.readFileSync(file);
const found = findTarget(buf);
if (found.state === 'patched') {
  console.log('已打过补丁，无需重复操作。');
  process.exit(0);
}
if (found.state !== 'original') {
  console.error('未找到可识别的 usage 解析函数，当前 Kimi Code 版本可能不兼容，未做任何修改。');
  process.exit(1);
}
const backup = ensureBackup(file);
const res = applyPatch(buf);
try {
  fs.writeFileSync(file, buf);
} catch (e) {
  console.error('写入失败（Kimi Code 可能正在运行并占用文件，请完全退出 Kimi Code 后重试）: ' + e.message);
  process.exit(1);
}
console.log('已打补丁: ' + file);
console.log('目标文件: ' + res.name);
console.log('原版备份: ' + backup.file + (backup.created ? '（本次新建）' : '（沿用首次备份）'));
if (backup.archived) console.log('旧版备份已归档: ' + backup.archived);
console.log('写入后 SHA256: ' + sha256hex(buf));
