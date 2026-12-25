import fs from 'node:fs';
import { asarPath, backupPaths, restorePatch, sha256hex } from './patch-lib.mjs';

const file = asarPath();
if (!fs.existsSync(file)) {
  console.error('未找到 app.asar: ' + file);
  process.exit(1);
}
const { file: backupFile, meta: metaFile } = backupPaths();
if (fs.existsSync(backupFile)) {
  const buf = fs.readFileSync(backupFile);
  try {
    fs.writeFileSync(file, buf);
  } catch (e) {
    console.error('写入失败（Kimi Code 可能正在运行并占用文件，请完全退出 Kimi Code 后重试）: ' + e.message);
    process.exit(1);
  }
  let expect = '';
  try { expect = JSON.parse(fs.readFileSync(metaFile, 'utf8')).sha256 || ''; } catch (e) {}
  const hash = sha256hex(buf);
  console.log('已从备份还原: ' + file);
  console.log('还原后 SHA256: ' + hash + (expect && expect === hash ? '（与首次备份记录一致）' : ''));
  process.exit(0);
}
const buf = fs.readFileSync(file);
const res = restorePatch(buf);
try {
  fs.writeFileSync(file, buf);
} catch (e) {
  console.error('写入失败（Kimi Code 可能正在运行并占用文件，请完全退出 Kimi Code 后重试）: ' + e.message);
  process.exit(1);
}
console.log(res.already ? '当前已是原版，无需还原。' : '已反向还原补丁: ' + file);
console.log('还原后 SHA256: ' + sha256hex(buf));
