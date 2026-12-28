import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_ASAR = 'D:/Kimi Code/resources/app.asar';
export const DEFAULT_BACKUP_DIR = path.join(os.homedir(), '.kimi-code', 'kimi-usage-ui-backup');

export const OLD_FN = 'function I8e(e){if(e==null)return;let t=e.prompt_tokens??0,n=e.cached_tokens??e.prompt_tokens_details?.cached_tokens,r=e.prompt_tokens_details?.cache_write_tokens??0;return{inputOther:t-(n??0)-r,output:e.completion_tokens??0,inputCacheRead:n,inputCacheCreation:r,raw:e}}';
export const NEW_FN = 'function I8e(e){if(!e)return;let d=e.prompt_tokens_details||{},n=d.cached_tokens??e.prompt_cache_hit_tokens??e.cached_tokens,r=d.cache_write_tokens|0;return{inputOther:(e.prompt_tokens|0)-(n|0)-r,output:e.completion_tokens|0,inputCacheRead:n,inputCacheCreation:r,raw:e}}';
export const LEGACY_OLD_FN = 'function x6e(e){if(e==null)return;let t=e.prompt_tokens??0,n=e.cached_tokens??e.prompt_tokens_details?.cached_tokens,r=e.prompt_tokens_details?.cache_write_tokens??0;return{inputOther:t-(n??0)-r,output:e.completion_tokens??0,inputCacheRead:n,inputCacheCreation:r,raw:e}}';
export const LEGACY_NEW_FN = 'function x6e(e){if(!e)return;let d=e.prompt_tokens_details||{},n=d.cached_tokens??e.prompt_cache_hit_tokens??e.cached_tokens,r=d.cache_write_tokens|0;return{inputOther:(e.prompt_tokens|0)-(n|0)-r,output:e.completion_tokens|0,inputCacheRead:n,inputCacheCreation:r,raw:e}}';
export const FN_PAIRS = [
  { oldFn: OLD_FN, newFn: NEW_FN },
  { oldFn: LEGACY_OLD_FN, newFn: LEGACY_NEW_FN },
];

// 通用结构兜底：函数名/文件名变化后，按表达式换序做等长替换（details 优先于顶层 cached_tokens）
const GENERIC_OLD_RE = /([\w$]+)\.cached_tokens\?\?([\w$]+)\.prompt_tokens_details\?\.cached_tokens/g;
const GENERIC_NEW_RE = /([\w$]+)\.prompt_tokens_details\?\.cached_tokens\?\?([\w$]+)\.cached_tokens/g;
const GENERIC_FORWARD = '$2.prompt_tokens_details?.cached_tokens??$1.cached_tokens';
const GENERIC_BACKWARD = '$2.cached_tokens??$1.prompt_tokens_details?.cached_tokens';

export function genericSwap(content, toDetailsFirst) {
  const re = toDetailsFirst ? GENERIC_OLD_RE : GENERIC_NEW_RE;
  const rep = toDetailsFirst ? GENERIC_FORWARD : GENERIC_BACKWARD;
  const count = (content.match(re) || []).length;
  if (count !== 1) return null;
  const out = content.replace(re, rep);
  return out.length === content.length ? out : null;
}

export function sha256hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function parseHeader(buf) {
  const headerSize = buf.readUInt32LE(12);
  const headerRaw = buf.subarray(16, 16 + headerSize);
  const header = JSON.parse(headerRaw.toString('utf8'));
  const pad = (4 - (headerSize % 4)) % 4;
  return { headerSize, header, headerRaw, base: 16 + headerSize + pad };
}

export function findTarget(buf) {
  const { header, base } = parseHeader(buf);
  const out = header.files && header.files.out && header.files.out.files;
  if (!out) return { state: 'missing' };
  for (const name of Object.keys(out)) {
    const e = out[name];
    if (!e || e.files || !e.size || !/\.cjs$/.test(name)) continue;
    const start = base + Number(e.offset);
    const s = buf.subarray(start, start + e.size).toString('utf8');
    for (const pair of FN_PAIRS) {
      if (s.includes(pair.newFn)) return { state: 'patched', name, entry: e, pair };
      if (s.includes(pair.oldFn)) return { state: 'original', name, entry: e, pair };
    }
    if (s.includes('inputCacheRead') && s.includes('cache_write_tokens')) {
      if (genericSwap(s, false) !== null) return { state: 'patched', name, entry: e, pair: null, generic: true };
      if (genericSwap(s, true) !== null) return { state: 'original', name, entry: e, pair: null, generic: true };
    }
  }
  return { state: 'unknown' };
}

export function computeIntegrity(fileBuf, blockSize) {
  const bs = blockSize || 4194304;
  const hash = sha256hex(fileBuf);
  const blocks = [];
  for (let off = 0; off < fileBuf.length; off += bs) {
    blocks.push(sha256hex(fileBuf.subarray(off, Math.min(off + bs, fileBuf.length))));
  }
  return { hash, blocks };
}

export function applyPatch(buf) {
  const found = findTarget(buf);
  if (found.state === 'patched') return { already: true, name: found.name };
  if (found.state !== 'original') {
    throw new Error('未找到可识别的 usage 解析函数，当前 Kimi Code 版本可能不兼容，未做任何修改');
  }
  const { headerSize, base } = parseHeader(buf);
  const entry = found.entry;
  const start = base + Number(entry.offset);
  const oldContent = buf.subarray(start, start + entry.size).toString('utf8');
  const newContent = found.pair ? oldContent.replace(found.pair.oldFn, found.pair.newFn) : genericSwap(oldContent, true);
  if (newContent === null) throw new Error('通用兜底匹配失败，拒绝写入');
  if (newContent.length !== oldContent.length) throw new Error('替换后长度不一致，拒绝写入');
  if (Buffer.byteLength(newContent, 'utf8') !== entry.size) throw new Error('替换后字节长度不一致，拒绝写入');

  buf.write(newContent, start, 'utf8');

  const newFileBuf = buf.subarray(start, start + entry.size);
  const oldInt = entry.integrity;
  let newInt = null;
  if (oldInt && oldInt.hash) {
    newInt = computeIntegrity(newFileBuf, oldInt.blockSize);
    if (oldInt.blocks && oldInt.blocks.length !== newInt.blocks.length) {
      throw new Error('integrity 分块数量变化，拒绝写入');
    }
    let headerStr = buf.subarray(16, 16 + headerSize).toString('utf8');
    const pairs = [[`"hash":"${oldInt.hash}"`, `"hash":"${newInt.hash}"`]];
    (oldInt.blocks || []).forEach((b, i) => pairs.push([`"${b}"`, `"${newInt.blocks[i]}"`]));
    for (const [from, to] of pairs) {
      const count = headerStr.split(from).length - 1;
      if (count !== 1) throw new Error(`integrity 字段在 header 中出现 ${count} 次（应为 1 次），拒绝写入`);
      headerStr = headerStr.replace(from, to);
    }
    if (headerStr.length !== headerSize) throw new Error('header 长度变化，拒绝写入');
    buf.write(headerStr, 16, 'utf8');
  }
  return { already: false, name: found.name, integrity: newInt };
}

export function restorePatch(buf) {
  const found = findTarget(buf);
  if (found.state === 'original') return { already: true, name: found.name };
  if (found.state !== 'patched') throw new Error('当前 asar 状态无法识别，无法反向还原');
  const { headerSize, base } = parseHeader(buf);
  const entry = found.entry;
  const start = base + Number(entry.offset);
  const patched = buf.subarray(start, start + entry.size).toString('utf8');
  const restored = found.pair ? patched.replace(found.pair.newFn, found.pair.oldFn) : genericSwap(patched, false);
  if (restored === null) throw new Error('通用兜底反向还原失败，拒绝写入');
  if (restored.length !== patched.length) throw new Error('还原后长度不一致，拒绝写入');
  buf.write(restored, start, 'utf8');
  const oldInt = entry.integrity;
  if (oldInt && oldInt.hash) {
    const newInt = computeIntegrity(buf.subarray(start, start + entry.size), oldInt.blockSize);
    let headerStr = buf.subarray(16, 16 + headerSize).toString('utf8');
    const pairs = [[`"hash":"${oldInt.hash}"`, `"hash":"${newInt.hash}"`]];
    (oldInt.blocks || []).forEach((b, i) => pairs.push([`"${b}"`, `"${newInt.blocks[i]}"`]));
    for (const [from, to] of pairs) {
      const count = headerStr.split(from).length - 1;
      if (count !== 1) throw new Error(`integrity 字段在 header 中出现 ${count} 次（应为 1 次），拒绝写入`);
      headerStr = headerStr.replace(from, to);
    }
    if (headerStr.length !== headerSize) throw new Error('header 长度变化，拒绝写入');
    buf.write(headerStr, 16, 'utf8');
  }
  return { already: false, name: found.name };
}

export function candidateAsarPaths(env = process.env) {
  const list = [];
  if (env.KIMI_DESKTOP_ASAR) list.push(env.KIMI_DESKTOP_ASAR);
  list.push(DEFAULT_ASAR);
  for (const base of ['C:', 'D:', 'E:', 'F:']) {
    list.push(path.join(base + '\\', 'Kimi Code', 'resources', 'app.asar'));
    list.push(path.join(base + '\\', 'Program Files', 'Kimi Code', 'resources', 'app.asar'));
  }
  if (env.LOCALAPPDATA) list.push(path.join(env.LOCALAPPDATA, 'Programs', 'Kimi Code', 'resources', 'app.asar'));
  list.push(path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Kimi Code', 'resources', 'app.asar'));
  return [...new Set(list)];
}

export function asarPath(env = process.env) {
  if (env.KIMI_DESKTOP_ASAR) return env.KIMI_DESKTOP_ASAR;
  for (const p of candidateAsarPaths(env)) {
    try { if (fs.existsSync(p)) return p; } catch (e) {}
  }
  return DEFAULT_ASAR;
}

export function backupPaths(env = process.env) {
  const dir = env.KIMI_USAGE_ASAR_BACKUP || DEFAULT_BACKUP_DIR;
  return { dir, file: path.join(dir, 'app.asar'), meta: path.join(dir, 'app.asar.meta.json') };
}

export function ensureBackup(asarFile, env = process.env) {
  const { dir, file, meta } = backupPaths(env);
  const currentHash = sha256hex(fs.readFileSync(asarFile));
  if (fs.existsSync(file)) {
    const backupHash = sha256hex(fs.readFileSync(file));
    if (backupHash === currentHash) return { created: false, file };
    fs.mkdirSync(dir, { recursive: true });
    const archived = path.join(dir, `app.asar.bak-${backupHash.slice(0, 8)}`);
    if (!fs.existsSync(archived)) fs.copyFileSync(file, archived);
    fs.copyFileSync(asarFile, file);
    fs.writeFileSync(meta, JSON.stringify({ source: asarFile, sha256: currentHash, at: new Date().toISOString(), archivedBackup: archived }, null, 2), 'utf8');
    return { created: true, file, archived };
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(asarFile, file);
  fs.writeFileSync(meta, JSON.stringify({ source: asarFile, sha256: currentHash, at: new Date().toISOString() }, null, 2), 'utf8');
  return { created: true, file };
}
