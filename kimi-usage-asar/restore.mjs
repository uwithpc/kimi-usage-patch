import fs from 'node:fs';
import { asarPath, backupPaths, findTarget, restorePatch, sha256hex } from './patch-lib.mjs';

const file = asarPath();
if (!fs.existsSync(file)) {
  console.error('未找到 app.asar: ' + file);
  process.exit(1);
}
const buf = fs.readFileSync(file);
const found = findTarget(buf);
if (found.state === 'patched') {
  restorePatch(buf);
  try {
    fs.writeFileSync(file, buf);
  } catch (e) {
    console.error('写入失败（Kimi Code 可能正在运行并占用文件，请完全退出 Kimi Code 后重试）: ' + e.message);
    process.exit(1);
  }
  console.log('已反向还原补丁: ' + file);
  console.log('还原后 SHA256: ' + sha256hex(buf));
  process.exit(0);
}
if (found.state === 'original') {
  console.log('当前已是原版，无需还原。');
  process.exit(0);
}
const { file: backupFile } = backupPaths();
if (fs.existsSync(backupFile)) {
  const backupHash = sha256hex(fs.readFileSync(backupFile));
  const curHash = sha256hex(buf);
  if (backupHash === curHash) {
    console.log('当前文件与备份一致（已是原版），无需还原。');
    process.exit(0);
  }
  console.error('当前 app.asar 无法识别，且备份对应的是另一个版本（Kimi Code 更新过）；为免把新版降级，已拒绝用旧备份覆盖。');
  process.exit(1);
}
console.error('当前 app.asar 状态无法识别，且没有可用备份。');
process.exit(1);
