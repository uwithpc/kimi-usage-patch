import fs from 'node:fs';
import { asarPath, backupPaths, findTarget, sha256hex } from './patch-lib.mjs';

const file = asarPath();
if (!fs.existsSync(file)) {
  console.error('未找到 app.asar: ' + file);
  process.exit(1);
}
const buf = fs.readFileSync(file);
const found = findTarget(buf);
const { file: backupFile } = backupPaths();
console.log('目标文件: ' + file);
console.log('补丁状态: ' + ({ patched: '已打补丁', original: '原版（未打补丁）', unknown: '未识别（版本不兼容）', missing: '结构异常' }[found.state] || found.state));
if (found.name) console.log('目标模块: ' + found.name);
console.log('当前 SHA256: ' + sha256hex(buf));
console.log('原版备份: ' + (fs.existsSync(backupFile) ? '存在 (' + backupFile + ')' : '不存在'));
