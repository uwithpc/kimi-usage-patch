import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kts-ui-test-'));
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

try {
  // ---- Part 1: 补丁脚本测试（隔离临时目录） ----
  const fakeDist = path.join(tmp, 'desktop-dist');
  fs.mkdirSync(fakeDist);
  const { stripPatch, desktopDistPath } = await import('./patch-lib.mjs');
  const cleanBoot = stripPatch(fs.readFileSync(path.join(desktopDistPath(), 'boot.js'), 'utf8'));
  fs.writeFileSync(path.join(fakeDist, 'boot.js'), cleanBoot, 'utf8');
  const env = { ...process.env, KIMI_DESKTOP_DIST: fakeDist, KIMI_USAGE_UI_BACKUP: path.join(tmp, 'backup') };
  const origHash = sha(path.join(fakeDist, 'boot.js'));

  execFileSync(process.execPath, [path.join(root, 'apply.mjs')], { env, stdio: 'pipe' });
  const afterApply1 = fs.readFileSync(path.join(fakeDist, 'boot.js'), 'utf8');
  assert.equal((afterApply1.match(/KIMI_USAGE_UI_PATCH_START/g) || []).length, 1);
  execFileSync(process.execPath, [path.join(root, 'apply.mjs')], { env, stdio: 'pipe' });
  const afterApply2 = fs.readFileSync(path.join(fakeDist, 'boot.js'), 'utf8');
  assert.equal((afterApply2.match(/KIMI_USAGE_UI_PATCH_START/g) || []).length, 1, '重复 apply 应幂等');
  assert.equal(fs.readFileSync(path.join(tmp, 'backup', 'boot.js'), 'utf8').includes('KIMI_USAGE_UI_PATCH_START'), false, '备份必须保持原版');
  execFileSync(process.execPath, [path.join(root, 'restore.mjs')], { env, stdio: 'pipe' });
  assert.equal(sha(path.join(fakeDist, 'boot.js')), origHash, 'restore 后 SHA256 必须与原版完全一致');
  console.log('PASS 1: apply 幂等 + 原版备份不被覆盖 + restore 哈希 100% 还原');

  // ---- Part 2: 浏览器沙箱测试 injected.js ----
  class El {
    constructor(tag) {
      this.tagName = (tag || 'div').toUpperCase();
      this.children = [];
      this.parentElement = null;
      this.attributes = {};
      this.className = '';
      this._text = '';
      this.innerHTML = '';
      this.listeners = {};
      this.style = {};
      this.offsetHeight = 260;
      const self = this;
      this.classList = { contains: (c) => self.className.split(/\s+/).includes(c) };
    }
    get textContent() { return this._text || this.innerHTML.replace(/<[^>]+>/g, ''); }
    set textContent(v) { this._text = String(v); this.innerHTML = ''; this.children = []; }
    get previousElementSibling() {
      if (!this.parentElement) return null;
      const i = this.parentElement.children.indexOf(this);
      return i > 0 ? this.parentElement.children[i - 1] : null;
    }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    getAttribute(k) { return this.attributes[k] !== undefined ? this.attributes[k] : null; }
    appendChild(c) { if (c.parentElement) c.parentElement.removeChild(c); c.parentElement = this; this.children.push(c); return c; }
    insertBefore(c, ref) {
      if (c.parentElement) c.parentElement.removeChild(c);
      c.parentElement = this;
      const i = this.children.indexOf(ref);
      if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
      return c;
    }
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentElement = null; }
    remove() { if (this.parentElement) this.parentElement.removeChild(this); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    contains(el) { let p = el; while (p) { if (p === this) return true; p = p.parentElement; } return false; }
    getBoundingClientRect() { return { left: 100, right: 460, top: 180, bottom: 220 }; }
    closest(sel) { let p = this.parentElement; while (p) { if (matchSel(p, sel)) return p; p = p.parentElement; } return null; }
    querySelectorAll(sel) { const out = []; walk(this, (n) => { if (n !== this && matchSel(n, sel)) out.push(n); }); return out; }
    querySelector(sel) {
      if (sel.startsWith(':scope > .')) {
        const cls = sel.slice(10);
        return this.children.find((c) => c.classList.contains(cls)) || null;
      }
      return this.querySelectorAll(sel)[0] || null;
    }
  }
  function matchSel(el, sel) {
    if (el.tagName === undefined) return false;
    if (sel === 'textarea') return el.tagName === 'TEXTAREA';
    if (sel === '.se.on[data-session-id]') return el.classList.contains('se') && el.classList.contains('on') && el.getAttribute('data-session-id') !== null;
    if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
    if (sel === '[data-turn-id]') return el.getAttribute('data-turn-id') !== null;
    if (sel === '.se.on[data-session-id]') return el.classList.contains('se') && el.classList.contains('on') && el.getAttribute('data-session-id') !== null;
    return false;
  }
  function walk(node, fn) { fn(node); for (const c of node.children || []) walk(c, fn); }

  const docListeners = {};
  const document = {
    readyState: 'complete',
    documentElement: new El('html'),
    head: new El('head'),
    body: new El('body'),
    createElement: (tag) => new El(tag),
    addEventListener(type, fn) { (docListeners[type] ||= new Set()).add(fn); },
    removeEventListener(type, fn) { if (docListeners[type]) docListeners[type].delete(fn); },
    querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel); },
    querySelector(sel) { return this.documentElement.querySelector(sel); },
  };

  class FakeWS {
    constructor() { this.ls = []; }
    addEventListener(t, fn) { if (t === 'message') this.ls.push(fn); }
    emit(data) { for (const fn of this.ls) fn({ data: JSON.stringify(data) }); }
  }
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const win = {
    WebSocket: FakeWS, localStorage, innerWidth: 1400, innerHeight: 900,
    fetch: () => Promise.resolve({ headers: { get: () => '' } }),
    setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id), setInterval: () => 1,
    MutationObserver: class { constructor() {} observe() {} },
  };
  const ctx = vm.createContext({ ...win, window: win, document, localStorage, MutationObserver: win.MutationObserver, console });
  vm.runInContext(fs.readFileSync(path.join(root, 'injected.js'), 'utf8'), ctx);
  assert.ok(win.__ktsUiLoaded, '脚本顶层执行应成功');

  document.documentElement.appendChild(document.head);
  document.documentElement.appendChild(document.body);
  const t0El = new El('div'); t0El.className = 'a-msg turn-anchor'; t0El.setAttribute('data-turn-id', '09c9aab0-603a-4752-9477-66aee8497597:0');
  const t1El = new El('div'); t1El.className = 'a-msg turn-anchor'; t1El.setAttribute('data-turn-id', '4eb300e8-d759-467a-8c76-6ca5a205de96:0');
  document.body.appendChild(t0El); document.body.appendChild(t1El);
  const composerWrap = new El('div');
  composerWrap.className = 'composer';
  const composerCard = new El('div');
  composerCard.className = 'composer-card';
  composerWrap.appendChild(composerCard); document.body.appendChild(composerWrap);
  const underlyingBtn = new El('button'); underlyingBtn.className = 'real-btn';
  document.body.appendChild(underlyingBtn);
  let underlyingClicked = 0;
  underlyingBtn.addEventListener('click', () => { underlyingClicked++; });

  const ws = new win.WebSocket('ws://test');
  ws.emit({
    session_id: 'session_A',
    turns: [{
      id: 'msg_aaa', turn_id: 0, ordinal: 1, turn_number: 1,
      started_at: '2026-01-01T00:00:00.000Z', ended_at: '2026-01-01T00:00:20.000Z', status: 'ended',
      usage: { input_other: 300, input_cache_read: 3000, input_cache_creation: 0, output: 150 },
      steps: [
        { index: 1, started_at: '2026-01-01T00:00:00.000Z', ended_at: '2026-01-01T00:00:05.000Z', usage: { input_other: 100, input_cache_read: 1000, input_cache_creation: 0, output: 50 } },
        { index: 2, started_at: '2026-01-01T00:00:05.000Z', ended_at: '2026-01-01T00:00:13.000Z', usage: { input_other: 200, input_cache_read: 2000, input_cache_creation: 0, output: 100 } },
      ],
      items: [
        { kind: 'tool', id: '09c9aab0-603a-4752-9477-66aee8497597', started_at: '2026-01-01T00:00:13.000Z', ended_at: '2026-01-01T00:00:16.000Z' },
      ],
    }],
  });
  const stepEv = (step, io, cr, out, ft, st) => ({ session_id: 'session_A', turn_id: 1, step, usage: { input_other: io, input_cache_read: cr, input_cache_creation: 0, output: out }, timing: { first_token_ms: ft, stream_ms: st } });
  ws.emit(stepEv(1, 50, 0, 20, 1000, 2000));
  ws.emit(stepEv(1, 50, 0, 20, 1000, 2000));
  ws.emit(stepEv(2, 30, 100, 30, 2000, 3000));
  ws.emit({ session_id: 'session_A', type: 'context', context_tokens: 75000, max_context_tokens: 100000 });
  await new Promise((r) => setTimeout(r, 900));
  if (win.__ktsLastError) console.error('渲染错误:', win.__ktsLastError);

  const pills = document.body.querySelectorAll('.kts-pill');
  assert.equal(pills.length, 2, `应只有2个胶囊, 实际 ${pills.length}`);
  assert.ok(pills[0].textContent.includes('用量 3.5k tok') && pills[0].textContent.includes('用时 20秒') && pills[0].textContent.includes('命中 90.91%'));
  assert.ok(pills[1].textContent.includes('用量 230 tok'));
  const bar = document.querySelector('.kts-statusbar');
  assert.ok(bar && bar.innerHTML.includes('2 轮 4 步 · 10 tok/s') && bar.innerHTML.includes('3.7k tok · 缓存命中 89.08%'));
  assert.equal(bar.parentElement, composerWrap, '状态条应挂在 .composer 容器内');
  assert.equal(composerWrap.children.indexOf(bar), composerWrap.children.indexOf(composerCard) + 1, '状态条应紧跟 .composer-card 之后');
  assert.ok(!bar.style.position, '流式挂载时不应残留 fixed 内联样式');
  assert.ok(!bar.style.bottom && !bar.style.right, '流式挂载时不应残留定位内联样式');
  const diagKey = Object.keys(store).find((k) => k.startsWith('kts-diag-'));
  assert.ok(diagKey, '应写入按会话保存的诊断');
  const diag = JSON.parse(store[diagKey]);
  assert.equal(diag.matchedByUuid, 1, 'turn0 应通过 UUID 精确映射: ' + JSON.stringify(diag));
  assert.equal(diag.matchedByOrder, 1, 'turn1 无 uuid 应走顺序兜底');
  console.log('PASS 2: 统计计算正确，UUID 精确映射 + 顺序兜底命中');

  // 打开/关闭弹窗 + 防遮挡压力测试
  const fireDocPointerDown = (target) => {
    const set = docListeners.pointerdown ? Array.from(docListeners.pointerdown) : [];
    for (const fn of set) fn({ target });
  };
  for (let round = 0; round < 20; round++) {
    pills[0].listeners.click[0].call(pills[0], { stopPropagation() {} });
    let cards = document.body.querySelectorAll('.kts-card');
    assert.equal(cards.length, 1, `第${round + 1}次打开应有1张卡片`);
    assert.equal(document.body.querySelectorAll('.kts-overlay').length, 0, '不允许出现全屏overlay元素');
    // 点卡片内部：不应关闭
    const inner = new El('span'); cards[0].appendChild(inner);
    fireDocPointerDown(inner);
    assert.equal(document.body.querySelectorAll('.kts-card').length, 1, '点卡片内部不应关闭');
    // 点外部：应关闭并摘除监听
    fireDocPointerDown(underlyingBtn);
    assert.equal(document.body.querySelectorAll('.kts-card').length, 0, `第${round + 1}次点外部应关闭`);
    assert.equal(docListeners.pointerdown ? docListeners.pointerdown.size : 0, 0, '关闭后必须摘除 document pointerdown 监听');
    underlyingBtn.listeners.click[0]();
    assert.equal(underlyingClicked, round + 1, '底层按钮点击必须正常');
  }
  console.log('PASS 3: 弹窗开关20次压力测试通过：无 overlay 残留、监听器全部摘除、底层按钮点击正常');

  // 弹窗内容断言
  pills[0].listeners.click[0].call(pills[0], { stopPropagation() {} });
  let cards = document.body.querySelectorAll('.kts-card');
  assert.ok(cards[0].innerHTML.includes('本轮性能与用量概况') && cards[0].innerHTML.includes('3,450 tok') && cards[0].innerHTML.includes('3,300 tok'));
  // 用关闭按钮 × 关闭
  const closeBtn = new El('span'); closeBtn.className = 'kts-close';
  cards[0].listeners.click[0]({ stopPropagation() {}, target: closeBtn });
  assert.equal(document.body.querySelectorAll('.kts-card').length, 0, '点 × 应关闭卡片');
  assert.equal(docListeners.pointerdown ? docListeners.pointerdown.size : 0, 0, '点 × 关闭后监听器应摘除');

  bar.listeners.click[0]({ stopPropagation() {}, target: (() => { const c = new El('span'); c.setAttribute('data-kts-act', 'sess'); c.parentElement = bar; return c; })() });
  cards = document.body.querySelectorAll('.kts-card');
  assert.ok(cards[0].innerHTML.includes('会话统计') && cards[0].innerHTML.includes('21秒') && cards[0].innerHTML.includes('1.5秒') && cards[0].innerHTML.includes('10 tok/s'));
  fireDocPointerDown(underlyingBtn);
  bar.listeners.click[0]({ stopPropagation() {}, target: (() => { const c = new El('span'); c.setAttribute('data-kts-act', 'tok'); c.parentElement = bar; return c; })() });
  cards = document.body.querySelectorAll('.kts-card');
  assert.ok(cards[0].innerHTML.includes('3,680 tok') && cards[0].innerHTML.includes('89.08%') && cards[0].innerHTML.includes('380 tok') && cards[0].innerHTML.includes('3,100 tok') && cards[0].innerHTML.includes('200 tok'));
  fireDocPointerDown(underlyingBtn);
  assert.equal(document.body.querySelectorAll('.kts-card').length, 0);
  console.log('PASS 4: 单轮弹窗、会话统计弹窗、Token 用量弹窗内容与关闭行为全部正确');

  // PASS 5: 新一轮 DOM 先出现、usage 数据未到，不能把上一轮数据挂到新容器
  const t2El = new El('div'); t2El.className = 'a-msg turn-anchor'; t2El.setAttribute('data-turn-id', 'aaaaaaaa-1111-2222-3333-444444444444:0');
  document.body.appendChild(t2El);
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(t2El.querySelectorAll('.kts-pill').length, 0, '新轮数据未到前不应出现胶囊');
  assert.equal(document.body.querySelectorAll('.kts-pill').length, 2, '已有轮次的胶囊应保持不变');
  ws.emit({ session_id: 'session_A', turn_id: 2, step: 1, usage: { input_other: 10, input_cache_read: 20, input_cache_creation: 0, output: 5 } });
  await new Promise((r) => setTimeout(r, 900));
  const t2Pills = t2El.querySelectorAll('.kts-pill');
  assert.equal(t2Pills.length, 1, '新轮数据到达后应出现1个胶囊');
  assert.ok(t2Pills[0].textContent.includes('用量 35 tok'), '新胶囊应显示新轮用量 35 tok，实际: ' + t2Pills[0].textContent);
  assert.ok(!t2Pills[0].textContent.includes('230'), '新胶囊不能显示上一轮的 230 tok');
  console.log('PASS 5: 新一轮开始时不再显示上一轮用量，数据到达后显示新轮正确用量');

  // PASS 6: 切换会话以侧边栏 .se.on[data-session-id] 为准，旧会话胶囊清理、新会话胶囊/状态条正确
  const rowA = new El('div'); rowA.className = 'se on'; rowA.setAttribute('data-session-id', 'session_A');
  const rowB = new El('div'); rowB.className = 'se'; rowB.setAttribute('data-session-id', 'session_B');
  document.body.appendChild(rowA); document.body.appendChild(rowB);
  ws.emit({
    session_id: 'session_B',
    turns: [{
      id: 'msg_bbb', turn_id: 0, ordinal: 1, turn_number: 1,
      started_at: '2026-01-02T00:00:00.000Z', ended_at: '2026-01-02T00:00:10.000Z', status: 'ended',
      usage: { input_other: 100, input_cache_read: 900, input_cache_creation: 0, output: 50 },
      steps: [{ index: 1, started_at: '2026-01-02T00:00:00.000Z', ended_at: '2026-01-02T00:00:10.000Z', usage: { input_other: 100, input_cache_read: 900, input_cache_creation: 0, output: 50 } }],
      items: [{ kind: 'tool', id: 'bbbbbbbb-1111-2222-3333-444444444444', started_at: '2026-01-02T00:00:05.000Z', ended_at: '2026-01-02T00:00:08.000Z' }],
    }],
  });
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(document.body.querySelectorAll('.kts-pill').length, 3, '后台会话数据不应顶替当前会话');
  assert.ok(document.querySelector('.kts-statusbar').innerHTML.includes('3.7k tok'), '状态条仍应是当前会话 session_A 的数值');

  rowA.className = 'se'; rowB.className = 'se on';
  const tB0El = new El('div'); tB0El.className = 'a-msg turn-anchor'; tB0El.setAttribute('data-turn-id', 'bbbbbbbb-1111-2222-3333-444444444444:0');
  document.body.appendChild(tB0El);
  for (const fn of docListeners.click || []) fn({});
  await new Promise((r) => setTimeout(r, 900));
  const pillsB = document.body.querySelectorAll('.kts-pill');
  assert.equal(pillsB.length, 1, `切换后只应保留 session_B 的胶囊, 实际 ${pillsB.length}`);
  assert.equal(tB0El.querySelectorAll('.kts-pill').length, 1, 'session_B 的轮次容器应挂上胶囊');
  assert.ok(pillsB[0].textContent.includes('1.1k tok') && pillsB[0].textContent.includes('命中 90.00%'), 'session_B 胶囊数值错误: ' + pillsB[0].textContent);
  assert.ok(document.querySelector('.kts-statusbar').innerHTML.includes('1 轮 1 步') && document.querySelector('.kts-statusbar').innerHTML.includes('1.1k tok'), '状态条应切换为 session_B 的数值');
  const diagB = JSON.parse(store['kts-diag-' + 'session_B'.slice(0, 12)]);
  assert.equal(diagB.sessionId, 'session_B', '诊断应记录当前会话');
  assert.equal(diagB.domActive, 'session_B', '诊断应记录侧边栏当前会话');

  rowA.className = 'se on'; rowB.className = 'se';
  tB0El.remove();
  for (const fn of docListeners.click || []) fn({});
  await new Promise((r) => setTimeout(r, 900));
  const pillsA2 = document.body.querySelectorAll('.kts-pill');
  assert.equal(pillsA2.length, 3, `切回 session_A 应恢复3个胶囊, 实际 ${pillsA2.length}`);
  assert.equal(t0El.querySelectorAll('.kts-pill').length, 1, '切回后 session_A 轮次容器应重新挂上胶囊');
  assert.ok(document.querySelector('.kts-statusbar').innerHTML.includes('3.7k tok'), '切回后状态条应恢复 session_A 的数值');
  console.log('PASS 6: 反复切换会话时按侧边栏当前会话渲染，旧胶囊清理、新胶囊与状态条均正确');

  console.log('\n全部测试通过。');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
