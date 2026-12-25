import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const scriptDir = path.dirname(fileURLToPath(import.meta.url));
export const START_MARK = '/* KIMI_USAGE_UI_PATCH_START */';
export const END_MARK = '/* KIMI_USAGE_UI_PATCH_END */';
export const DEFAULT_DESKTOP_DIST = 'D:/Kimi Code/resources/desktop-dist';
export const DEFAULT_BACKUP_DIR = path.join(os.homedir(), '.kimi-code', 'kimi-usage-ui-backup');

export function candidateDesktopDists(env = process.env) {
  const list = [];
  if (env.KIMI_DESKTOP_DIST) list.push(env.KIMI_DESKTOP_DIST);
  list.push(DEFAULT_DESKTOP_DIST);
  for (const base of ['C:', 'D:', 'E:', 'F:']) {
    list.push(path.join(base + '\\', 'Kimi Code', 'resources', 'desktop-dist'));
    list.push(path.join(base + '\\', 'Program Files', 'Kimi Code', 'resources', 'desktop-dist'));
  }
  if (env.LOCALAPPDATA) list.push(path.join(env.LOCALAPPDATA, 'Programs', 'Kimi Code', 'resources', 'desktop-dist'));
  list.push(path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Kimi Code', 'resources', 'desktop-dist'));
  return [...new Set(list)];
}

export function desktopDistPath(env = process.env) {
  if (env.KIMI_DESKTOP_DIST) return env.KIMI_DESKTOP_DIST;
  for (const p of candidateDesktopDists(env)) {
    try { if (fs.existsSync(path.join(p, 'boot.js'))) return p; } catch (e) {}
  }
  return DEFAULT_DESKTOP_DIST;
}

export function getPaths() {
  const desktopDist = desktopDistPath();
  const backupDir = process.env.KIMI_USAGE_UI_BACKUP || DEFAULT_BACKUP_DIR;
  return {
    desktopDist,
    bootFile: path.join(desktopDist, 'boot.js'),
    backupDir,
    backupBoot: path.join(backupDir, 'boot.js'),
    backupMeta: path.join(backupDir, 'backup.json'),
    sourceJs: path.join(scriptDir, 'injected.js'),
  };
}

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function stripPatch(content) {
  const re = /\r?\n?\/\* KIMI_USAGE_UI_PATCH_START \*\/[\s\S]*?\/\* KIMI_USAGE_UI_PATCH_END \*\/\r?\n?/g;
  return content.replace(re, (m) => (m.endsWith('\n\n') ? '\n' : '\n'));
}

export function buildBlock(sourceJs) {
  // 语法预检，出错时抛异常阻止写入坏代码
  new Function(sourceJs);
  return `\n${START_MARK}\n${sourceJs}\n${END_MARK}\n`;
}

export function hasPatch(content) {
  return content.includes(START_MARK) && content.includes(END_MARK);
}
