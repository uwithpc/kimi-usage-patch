import fs from 'node:fs';
import { getPaths, sha256, stripPatch, buildBlock, hasPatch } from './patch-lib.mjs';

const p = getPaths();
if (!fs.existsSync(p.bootFile)) {
  console.error(`找不到目标文件: ${p.bootFile}`);
  process.exit(1);
}
if (!fs.existsSync(p.sourceJs)) {
  console.error(`找不到注入脚本源文件: ${p.sourceJs}`);
  process.exit(1);
}

const orig = fs.readFileSync(p.bootFile, 'utf8');
const clean = stripPatch(orig);

// 只有从未备份过时才创建原始备份，绝不覆盖已有备份（防止覆盖成打过补丁的版本）
let createdBackup = false;
if (!fs.existsSync(p.backupBoot)) {
  fs.mkdirSync(p.backupDir, { recursive: true });
  fs.writeFileSync(p.backupBoot, Buffer.from(clean, 'utf8'));
  fs.writeFileSync(p.backupMeta, JSON.stringify({
    sourcePath: p.bootFile,
    sha256: sha256(Buffer.from(clean, 'utf8')),
    backedUpAt: new Date().toISOString(),
  }, null, 2) + '\n', 'utf8');
  createdBackup = true;
}

const block = buildBlock(fs.readFileSync(p.sourceJs, 'utf8'));
const next = clean.replace(/\s+$/, '') + '\n' + block;

fs.writeFileSync(p.bootFile, next, 'utf8');
console.log(`已打补丁: ${p.bootFile}`);
console.log(`本次新备份原版: ${createdBackup ? '是 -> ' + p.backupBoot : '否（沿用首次备份）'}`);
console.log(`写入后 SHA256: ${sha256(fs.readFileSync(p.bootFile))}`);
