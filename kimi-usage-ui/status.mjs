import fs from 'node:fs';
import { getPaths, sha256, hasPatch } from './patch-lib.mjs';

const p = getPaths();
if (!fs.existsSync(p.bootFile)) {
  console.log(`目标文件不存在: ${p.bootFile}`);
  process.exit(1);
}
const cur = fs.readFileSync(p.bootFile);
const patched = hasPatch(cur.toString('utf8'));
console.log(`目标文件: ${p.bootFile}`);
console.log(`补丁状态: ${patched ? '已打补丁（含 KIMI_USAGE_UI 标记块）' : '未打补丁（原版）'}`);
console.log(`当前 SHA256: ${sha256(cur)}`);
if (fs.existsSync(p.backupBoot)) {
  console.log(`首次原版备份: 存在 (${p.backupBoot})，SHA256=${sha256(fs.readFileSync(p.backupBoot))}`);
} else {
  console.log('首次原版备份: 不存在');
}
