import fs from 'node:fs';
import { getPaths, sha256, stripPatch, hasPatch } from './patch-lib.mjs';

const p = getPaths();
if (!fs.existsSync(p.bootFile)) {
  console.error(`找不到目标文件: ${p.bootFile}`);
  process.exit(1);
}

const currentBuf = fs.readFileSync(p.bootFile);
const current = currentBuf.toString('utf8');
if (!hasPatch(current)) {
  console.log('当前 boot.js 不含本补丁标记，无需还原。');
  process.exit(0);
}

const stripped = stripPatch(current);

if (fs.existsSync(p.backupBoot)) {
  const backupBuf = fs.readFileSync(p.backupBoot);
  const strippedNorm = stripPatch(current);
  // 比较“剥掉补丁块并去掉首尾空白差异后”的结构，以及直接对比字节
  if (Buffer.compare(Buffer.from(strippedNorm, 'utf8'), backupBuf) === 0 || afterByteEquivalent(strippedNorm, backupBuf.toString('utf8'))) {
    fs.writeFileSync(p.bootFile, backupBuf);
    console.log(`已用首次备份完整恢复: ${p.bootFile}`);
    console.log(`SHA256 与原版一致: ${sha256(fs.readFileSync(p.bootFile)) === sha256(backupBuf)}`);
    process.exit(0);
  }
}

// 文件可能被官方升级替换过：只移除补丁块，绝不用旧文件覆盖新版
fs.writeFileSync(p.bootFile, stripped, 'utf8');
console.log(`已从 ${p.bootFile} 精确移除补丁代码块（保留当前文件其余内容）。`);

function afterByteEquivalent(a, b) {
  return a.replace(/\s+$/g, '') === b.replace(/\s+$/g, '');
}
