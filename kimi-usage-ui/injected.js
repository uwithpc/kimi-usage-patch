(function () {
  'use strict';
  try {
    if (window.__ktsUiLoaded) return;
    window.__ktsUiLoaded = true;

    var UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

    function mkUsage() { return { inputOther: 0, cacheRead: 0, cacheWrite: 0, output: 0 }; }
    function normUsage(u) {
      if (!u || typeof u !== 'object') return null;
      if (typeof u.input_other === 'number' || typeof u.inputOther === 'number' || typeof u.output === 'number') {
        return {
          inputOther: Number(u.input_other ?? u.inputOther) || 0,
          cacheRead: Number(u.input_cache_read ?? u.inputCacheRead) || 0,
          cacheWrite: Number(u.input_cache_creation ?? u.inputCacheCreation) || 0,
          output: Number(u.output) || 0,
        };
      }
      return null;
    }
    function addU(a, b) { a.inputOther += b.inputOther; a.cacheRead += b.cacheRead; a.cacheWrite += b.cacheWrite; a.output += b.output; }
    function sumU(u) { return u.inputOther + u.cacheRead + u.cacheWrite + u.output; }
    function toMs(v) {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
      return null;
    }
    function fmtInt(n) { return (Math.round(n) || 0).toLocaleString('en-US'); }
    function fmtCompact(n) {
      n = Math.round(n) || 0;
      if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
      if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
      return String(n);
    }
    function fmtDur(ms) {
      if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '-';
      const totalSec = Math.round(ms / 1000);
      if (totalSec < 1) return Math.round(ms) + 'ms';
      const m = Math.floor(totalSec / 60), s = totalSec % 60;
      return (m > 0 ? m + '分' : '') + s + '秒';
    }
    function fmtClock(ms) {
      if (!ms) return '';
      const d = new Date(ms);
      const p = (x) => String(x).padStart(2, '0');
      return p(d.getHours()) + ':' + p(d.getMinutes());
    }

    var sessions = Object.create(null);
    var activeSessionId = null;
    var rawFrameSample = null;
    var fetchLog = [];

    function domActiveSession() {
      try {
        var el = document.querySelector('.se.on[data-session-id]');
        var v = el && el.getAttribute('data-session-id');
        return v ? String(v) : null;
      } catch (e) { return null; }
    }
    function syncActiveFromDom() {
      var d = domActiveSession();
      if (d && d !== activeSessionId) { activeSessionId = d; return true; }
      return false;
    }
    function noteActiveSession(sid) {
      if (sid === undefined || sid === null || sid === '') return;
      sid = String(sid);
      var d = domActiveSession();
      if (d && d !== sid) return;
      if (activeSessionId !== sid) { activeSessionId = sid; scheduleRender(); }
    }

    function getSession(sid) {
      sid = String(sid || 'default');
      if (!sessions[sid]) {
        sessions[sid] = { id: sid, turns: Object.create(null), idMap: Object.create(null), uuidMap: Object.create(null), contextTokens: null, contextLimit: null, lastUpdate: Date.now() };
      }
      return sessions[sid];
    }

    function getTurn(sess, tid) {
      tid = String(tid);
      if (!sess.turns[tid]) {
        sess.turns[tid] = {
          turnId: tid, snapshotUsage: null, steps: Object.create(null), timings: Object.create(null),
          tools: Object.create(null), startMs: null, endMs: null, finished: false, sampleMeta: null,
        };
      }
      return sess.turns[tid];
    }

    function registerAlias(sess, turn, idVal) {
      if (idVal === undefined || idVal === null || idVal === '') return;
      const s = String(idVal);
      sess.idMap[s] = turn.turnId;
      const m = s.match(UUID_RE);
      if (m) sess.uuidMap[m[0].toLowerCase()] = turn.turnId;
    }

    function harvestUuidFromValue(sess, turn, v) {
      if (typeof v !== 'string' || v.length > 120) return;
      const m = v.match(UUID_RE);
      if (m) sess.uuidMap[m[0].toLowerCase()] = turn.turnId;
    }

    function mergeTurnObj(sess, turn, o) {
      registerAlias(sess, turn, o.turn_id);
      registerAlias(sess, turn, o.turnId);
      registerAlias(sess, turn, o.id);
      registerAlias(sess, turn, o.prompt_id);
      registerAlias(sess, turn, o.promptId);
      registerAlias(sess, turn, o.message_id);
      registerAlias(sess, turn, o.uuid);
      if (!turn.sampleMeta) {
        turn.sampleMeta = {
          keys: Object.keys(o).slice(0, 30),
          turn_id: o.turn_id ?? o.turnId ?? null,
          ordinal: o.ordinal ?? null,
          turn_number: o.turn_number ?? o.turnNumber ?? null,
          id: o.id ?? null,
        };
      }
      if (Array.isArray(o.prompt_ids)) {
        for (var pk = 0; pk < o.prompt_ids.length; pk++) registerAlias(sess, turn, o.prompt_ids[pk]);
      }
      if (Array.isArray(o.items)) {
        if (!turn._itemsSample && o.items.length) {
          turn._itemsSample = o.items.slice(0, 3).map(function (x) {
            return { type: x && x.type, keys: x ? Object.keys(x).slice(0, 12) : null, item_id: x && x.item_id, prompt_ids: x && x.prompt_ids };
          });
          turn._promptIds = o.prompt_ids || null;
        }
        for (var j = 0; j < o.items.length; j++) {
          var it = o.items[j];
          if (!it || typeof it !== 'object') continue;
          registerAlias(sess, turn, it.item_id);
          registerAlias(sess, turn, it.id);
          harvestUuidFromValue(sess, turn, it.id);
          harvestUuidFromValue(sess, turn, it.item_id);
          harvestUuidFromValue(sess, turn, it.uuid);
          harvestUuidFromValue(sess, turn, it.message_id);
          harvestUuidFromValue(sess, turn, it.prompt_id);
          if (Array.isArray(it.prompt_ids)) {
            for (var pi = 0; pi < it.prompt_ids.length; pi++) registerAlias(sess, turn, it.prompt_ids[pi]);
          }
          var kind = it.kind || it.type;
          if (kind === 'tool') {
            var key = it.item_id || it.tool_call_id || it.toolCallId || it.id || ('item_' + j);
            var endMs = toMs(it.ended_at ?? it.endedAt);
            var stMs = toMs(it.started_at ?? it.startedAt ?? it.created_at ?? it.createdAt);
            var dur = typeof it.duration_ms === 'number' ? it.duration_ms : (endMs !== null && stMs !== null && endMs >= stMs ? endMs - stMs : null);
            if (dur !== null) turn.tools[key] = dur;
          }
        }
      }
      if (Array.isArray(o.steps)) {
        for (var i = 0; i < o.steps.length; i++) {
          var s = o.steps[i];
          if (!s || typeof s !== 'object') continue;
          var idx = s.index !== undefined ? String(s.index) : String(Object.keys(turn.steps).length + 1);
          turn.steps[idx] = s;
        }
      }
      var st = toMs(o.started_at ?? o.startedAt ?? o.created_at ?? o.createdAt);
      if (st) turn.startMs = turn.startMs ? Math.min(turn.startMs, st) : st;
      var en = toMs(o.ended_at ?? o.endedAt ?? o.finished_at);
      if (en) { turn.endMs = en; turn.finished = true; }
      if (o.status === 'ended' || o.status === 'completed') turn.finished = true;
      var u = normUsage(o.usage);
      if (u && Array.isArray(o.steps) && o.steps.length > 0) turn.snapshotUsage = u;
    }

    function calcTurn(t) {
      var sumStepU = mkUsage(), modelMs = 0, stepCount = 0;
      var keys = Object.keys(t.steps).sort(function (a, b) { return Number(a) - Number(b); });
      for (var i = 0; i < keys.length; i++) {
        var s = t.steps[keys[i]];
        var u = normUsage(s.usage);
        if (u) { addU(sumStepU, u); stepCount++; }
        var a = toMs(s.started_at), b = toMs(s.ended_at);
        if (a !== null && b !== null && b >= a) modelMs += (b - a);
      }
      var usage = stepCount > 0 ? sumStepU : (t.snapshotUsage || mkUsage());
      if (stepCount === 0 && sumU(usage) > 0) stepCount = 1;
      var inTotal = usage.inputOther + usage.cacheRead + usage.cacheWrite;
      var totalTok = sumU(usage);
      var ttftSum = 0, ttftN = 0, streamMsSum = 0, tOutForTps = 0;
      var tk = Object.keys(t.timings);
      for (var j = 0; j < tk.length; j++) {
        var tm = t.timings[tk[j]];
        if (tm.firstMs !== null && Number.isFinite(tm.firstMs)) { ttftSum += tm.firstMs; ttftN++; }
        if (tm.streamMs !== null && Number.isFinite(tm.streamMs) && tm.streamMs > 0) { streamMsSum += tm.streamMs; tOutForTps += tm.output || 0; }
      }
      if (modelMs === 0 && ttftSum > 0) modelMs = ttftSum + streamMsSum;
      var toolMs = 0;
      var toolKeys = Object.keys(t.tools);
      for (var m = 0; m < toolKeys.length; m++) toolMs += t.tools[toolKeys[m]];
      var totalMs = t.endMs !== null && t.startMs !== null && t.endMs >= t.startMs ? (t.endMs - t.startMs) : null;
      var tps = streamMsSum > 50 && tOutForTps > 0 ? tOutForTps / (streamMsSum / 1000) : null;
      return {
        turnId: t.turnId, usage: usage, inTotal: inTotal, totalTok: totalTok,
        cachePct: inTotal > 0 ? (usage.cacheRead / inTotal * 100).toFixed(2) : null,
        stepCount: stepCount, totalMs: totalMs, modelMs: modelMs, toolMs: toolMs,
        ttftAvgMs: ttftN ? ttftSum / ttftN : null, tps: tps,
        streamMs: streamMsSum, outForTps: tOutForTps, startMs: t.startMs, finished: t.finished,
      };
    }

    function computeSummary(sid) {
      var sess = getSession(sid);
      var turns = [];
      for (var k in sess.turns) {
        if (!Object.prototype.hasOwnProperty.call(sess.turns, k)) continue;
        var c = calcTurn(sess.turns[k]);
        if (c.totalTok > 0 || c.stepCount > 0) turns.push(c);
      }
      turns.sort(function (a, b) {
        var an = Number(a.turnId), bn = Number(b.turnId);
        if (Number.isFinite(an) && Number.isFinite(bn) && an !== bn) return an - bn;
        return (a.startMs || 0) - (b.startMs || 0);
      });
      var u = mkUsage(), steps = 0, modelMs = 0, toolMs = 0, ttftSum = 0, ttftN = 0, streamMsAll = 0, outForTpsAll = 0;
      for (var i = 0; i < turns.length; i++) {
        var c = turns[i];
        addU(u, c.usage); steps += c.stepCount; modelMs += c.modelMs; toolMs += c.toolMs;
        if (c.ttftAvgMs !== null) { ttftSum += c.ttftAvgMs; ttftN++; }
        streamMsAll += c.streamMs; outForTpsAll += c.outForTps;
      }
      var inT = u.inputOther + u.cacheRead + u.cacheWrite;
      return {
        sessionId: sess.id, turns: turns, rounds: turns.length, steps: steps, usage: u,
        totalTok: sumU(u), inTotal: inT, cachePct: inT > 0 ? (u.cacheRead / inT * 100).toFixed(2) : null,
        modelMs: modelMs, toolMs: toolMs, ttftAvgMs: ttftN ? ttftSum / ttftN : null,
        tps: streamMsAll > 50 && outForTpsAll > 0 ? outForTpsAll / (streamMsAll / 1000) : null,
        contextTokens: sess.contextTokens, contextLimit: sess.contextLimit, lastUpdate: sess.lastUpdate,
      };
    }

    var budget = 0;
    function scan(val, ctx, depth) {
      if (val === null || typeof val !== 'object' || depth > 32) return;
      if (++budget > 100000) return;
      var cSid = ctx.sessionId, cTid = ctx.turnId, cStep = ctx.stepIndex;
      if (typeof val.session_id === 'string') cSid = val.session_id;
      else if (typeof val.sessionId === 'string') cSid = val.sessionId;
      if (val.turn_id !== undefined && val.turn_id !== null) cTid = val.turn_id;
      if (val.turnId !== undefined && val.turnId !== null) cTid = val.turnId;
      if (val.step_index !== undefined && val.step_index !== null) cStep = val.step_index;
      else if (val.step !== undefined && typeof val.step === 'number') cStep = val.step;
      else if (val.index !== undefined && typeof val.index === 'number' && val.usage) cStep = val.index;

      if (Array.isArray(val)) {
        for (var i = 0; i < val.length; i++) scan(val[i], { sessionId: cSid, turnId: cTid, stepIndex: cStep }, depth + 1);
        return;
      }

      var hasUsage = !!normUsage(val.usage);
      var isTurnSnapshot = (val.turn_id !== undefined || val.turnId !== undefined) && (Array.isArray(val.steps) || Array.isArray(val.items));

      if (cSid !== undefined && cSid !== null) {
        var sess = getSession(cSid);
        if (val.context_tokens !== undefined && val.max_context_tokens) {
          sess.contextTokens = Number(val.context_tokens) || 0;
          sess.contextLimit = Number(val.max_context_tokens) || null;
          noteActiveSession(cSid);
        }
        if (isTurnSnapshot && cTid !== undefined && cTid !== null) {
          mergeTurnObj(sess, getTurn(sess, cTid), val);
          noteActiveSession(cSid);
          if (!rawFrameSample) { try { rawFrameSample = JSON.stringify({ turn_keys: Object.keys(val), usage: val.usage, s0: val.steps && val.steps[0], prompt_ids: val.prompt_ids || null, itemsLen: val.items ? val.items.length : null, items0: val.items && val.items[0] ? { type: val.items[0].type, keys: Object.keys(val.items[0]).slice(0, 15), item_id: val.items[0].item_id, prompt_ids: val.items[0].prompt_ids } : null }); } catch (e) {} }
        } else if (cTid !== undefined && cTid !== null && hasUsage) {
          var t = getTurn(sess, cTid);
          var key = cStep !== undefined && cStep !== null ? String(cStep) : ('u_' + Math.round(val.time || toMs(val.timestamp) || 0));
          if (!t.steps[key]) t.steps[key] = { index: key, usage: val.usage, started_at: val.started_at, ended_at: val.ended_at };
          else if (val.usage) t.steps[key].usage = val.usage;
          if (val.timing) {
            t.timings[key] = {
              firstMs: val.timing.first_token_ms !== undefined ? Number(val.timing.first_token_ms) : null,
              streamMs: val.timing.stream_ms !== undefined ? Number(val.timing.stream_ms) : null,
              output: (normUsage(val.usage) || {}).output || 0,
            };
          }
          var st = toMs(val.started_at ?? val.startedAt);
          if (st) t.startMs = t.startMs ? Math.min(t.startMs, st) : st;
          noteActiveSession(cSid);
        }
      }

      for (var k in val) {
        if (!Object.prototype.hasOwnProperty.call(val, k)) continue;
        if (k === 'text' || k === 'argsRaw' || k === 'system_prompt') continue;
        var v = val[k];
        if (v && typeof v === 'object') scan(v, { sessionId: cSid, turnId: cTid, stepIndex: cStep }, depth + 1);
      }
    }

    function handleJson(j) {
      try { budget = 0; scan(j, { sessionId: null, turnId: null, stepIndex: null }, 0); scheduleRender(); } catch (e) { window.__ktsLastError = String(e && (e.stack || e)); }
    }
    function tryParseText(txt) {
      if (!txt || typeof txt !== 'string') return;
      var s = txt.trim();
      if (s[0] !== '{' && s[0] !== '[') return;
      try { handleJson(JSON.parse(s)); } catch (e) {}
    }

    var OrigWS = window.WebSocket;
    if (OrigWS) {
      try {
        window.WebSocket = new Proxy(OrigWS, {
          construct: function (Target, args) {
            var ws = Reflect.construct(Target, args);
            ws.addEventListener('message', function (ev) { try { if (typeof ev.data === 'string') tryParseText(ev.data); } catch (e) {} });
            return ws;
          },
        });
      } catch (e) { window.__ktsWsErr = String(e); window.WebSocket = OrigWS; }
    }

    var origFetch = window.fetch;
    if (origFetch) {
      window.fetch = function (input, init) {
        var url = '';
        try { url = typeof input === 'string' ? input : (input && input.url) || ''; } catch (e) {}
        var p = origFetch.apply(this, arguments);
        return p.then(function (res) {
          try {
            if (url && fetchLog.length < 40 && fetchLog.indexOf(url) === -1) fetchLog.push(url.slice(0, 180));
            try {
              if (res && res.ok) {
                var mSid = url.match(/\/sessions\/([^\/?#:]+)(?:[?#]|$)/);
                if (mSid && mSid[1]) noteActiveSession(decodeURIComponent(mSid[1]));
              }
            } catch (e) {}
            var ct = (res.headers.get('content-type') || '').toLowerCase();
            if (ct.indexOf('json') !== -1 || ct.indexOf('text') !== -1 || ct === '') {
              res.clone().text().then(function (t) { if (t && t.length < 20 * 1024 * 1024) tryParseText(t); }).catch(function () {});
            }
          } catch (e) {}
          return res;
        });
      };
    }

    var CSS = [
      '.kts-pill{display:inline-flex;align-items:center;gap:10px;padding:2px 8px;margin:6px 0 10px 2px;border-radius:6px;font-size:12px;line-height:20px;color:#8b8d98;background:transparent;cursor:pointer;user-select:none;width:max-content;max-width:100%;font-family:inherit;box-sizing:border-box}',
      '.kts-pill:hover{background:rgba(127,127,150,.12);color:#5f626d}',
      '.kts-statusbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;padding:6px 4px 0;margin:0;font-size:12px;color:#8b8d98;font-family:inherit;box-sizing:border-box}',
      '.kts-chip{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border-radius:6px;cursor:pointer;border:1px solid rgba(127,127,150,.2);background:transparent;color:inherit;line-height:20px;user-select:none}',
      '.kts-chip:hover{background:rgba(127,127,150,.12)}',
      '.kts-card{position:fixed;z-index:99999;width:360px;max-width:calc(100vw - 24px);max-height:min(70vh,480px);overflow:auto;background:#ffffff;color:#1f2328;border:1px solid rgba(127,127,150,.22);border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.14);padding:16px 18px;font-family:inherit;font-size:13px;box-sizing:border-box}',
      '.kts-card-title{font-size:14px;font-weight:600;margin-bottom:12px;padding-right:22px}',
      '.kts-close{position:absolute;top:10px;right:12px;width:20px;height:20px;line-height:18px;text-align:center;border-radius:6px;cursor:pointer;color:#8b8d98;font-size:15px;user-select:none}',
      '.kts-close:hover{background:rgba(127,127,150,.15);color:#5f626d}',
      '.kts-sec{margin:12px 0 4px;font-size:12px;color:#8b8d98}',
      '.kts-row{display:flex;justify-content:space-between;align-items:center;padding:8px 0;font-size:13px}',
      '.kts-row .k{color:#5f626d}.kts-row .v{font-variant-numeric:tabular-nums;font-weight:500}',
      'html[data-color-scheme="dark"] .kts-card{background:#26272b;color:#e6e8eb;border-color:rgba(255,255,255,.12);box-shadow:0 10px 30px rgba(0,0,0,.45)}',
      'html[data-color-scheme="dark"] .kts-row .k{color:#a5a8b2}',
    ].join('\n');

    var currentCard = null;
    var outsideListener = null;

    function closeCard() {
      try {
        if (outsideListener) {
          document.removeEventListener('pointerdown', outsideListener, true);
          outsideListener = null;
        }
        if (currentCard) { currentCard.remove(); currentCard = null; }
      } catch (e) {}
    }

    function escHtml(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

    function showCard(anchor, title, sections) {
      if (currentCard && currentCard._anchor === anchor) { closeCard(); return; }
      closeCard();
      var card = document.createElement('div');
      card.className = 'kts-card';
      var html = '<span class="kts-close" title="关闭">×</span><div class="kts-card-title">' + escHtml(title) + '</div>';
      for (var i = 0; i < sections.length; i++) {
        var sec = sections[i];
        if (sec.head) html += '<div class="kts-sec">' + escHtml(sec.head) + '</div>';
        for (var j = 0; j < sec.rows.length; j++) html += '<div class="kts-row"><span class="k">' + escHtml(sec.rows[j][0]) + '</span><span class="v">' + escHtml(sec.rows[j][1]) + '</span></div>';
      }
      card.innerHTML = html;
      document.body.appendChild(card);

      var r = anchor.getBoundingClientRect();
      var cw = Math.min(360, window.innerWidth - 24), ch = card.offsetHeight || 280;
      var left = Math.min(Math.max(12, r.left), window.innerWidth - cw - 12);
      var top = r.bottom + 8;
      if (top + ch > window.innerHeight - 12) top = Math.max(12, r.top - ch - 8);
      card.style.left = left + 'px'; card.style.top = top + 'px';

      card.addEventListener('click', function (e) {
        e.stopPropagation();
        var t = e.target;
        if (t && t.classList && t.classList.contains('kts-close')) closeCard();
      });

      outsideListener = function (ev) {
        try {
          var t = ev.target;
          if (t && (card === t || (card.contains && card.contains(t)))) return;
          if (t && (anchor === t || (anchor.contains && anchor.contains(t)))) return;
          closeCard();
        } catch (e) { closeCard(); }
      };
      document.addEventListener('pointerdown', outsideListener, true);
      card._anchor = anchor;
      currentCard = card;
    }

    function bindPillClick(existing) {
      if (existing._ktsClickBound) return;
      existing._ktsClickBound = true;
      existing.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var btn = this;
        var tid = btn.getAttribute('data-kts-bound-turn');
        var all = computeSummary(activeSessionId), target = null;
        for (var x = 0; x < all.turns.length; x++) if (all.turns[x].turnId === tid) target = all.turns[x];
        if (!target) return;
        showCard(btn, '本轮性能与用量概况', [
          { head: '耗时与生成速度', rows: [['总用时', fmtDur(target.totalMs)], ['输出速度', target.tps !== null ? target.tps.toFixed(1) + ' tok/s' : '-']] },
          { head: 'TOKEN 消耗分解', rows: [
            ['总消耗', fmtInt(target.totalTok) + ' tok'],
            ['输入' + (target.cachePct !== null ? '  命中 ' + target.cachePct + '%' : ''), fmtInt(target.inTotal) + ' tok'],
            ['未缓存输入', fmtInt(target.usage.inputOther) + ' tok'],
            ['缓存读取', fmtInt(target.usage.cacheRead) + ' tok'],
            ['输出', fmtInt(target.usage.output) + ' tok'],
          ] },
        ]);
      });
    }

    function findPill(cont) {
      for (var i = 0; i < cont.children.length; i++) {
        var c = cont.children[i];
        if (c.classList && c.classList.contains('kts-pill')) return c;
      }
      return null;
    }

    function clearPillAndBar() {
      try {
        var ps = document.querySelectorAll('.kts-pill');
        for (var i = 0; i < ps.length; i++) if (ps[i].parentElement) ps[i].remove();
        var b = document.querySelector('.kts-statusbar');
        if (b && b.parentElement) b.remove();
      } catch (e) {}
    }

    function render() {
      syncActiveFromDom();
      if (!activeSessionId || !sessions[activeSessionId]) { clearPillAndBar(); return; }
      var sess = sessions[activeSessionId];
      var sum = computeSummary(activeSessionId);
      var byTurn = Object.create(null);
      for (var i = 0; i < sum.turns.length; i++) byTurn[sum.turns[i].turnId] = sum.turns[i];

      var amsg = document.querySelectorAll('.a-msg');
      var containers = amsg.length ? amsg : document.querySelectorAll('[data-turn-id]');
      var matchedByAlias = 0, matchedByUuid = 0, matchedByOrder = 0;
      var domSample = [];

      // 第一遍：按 data-turn-id 精确匹配（item_id / prompt_ids 别名 + UUID）
      var targets = new Array(containers.length);
      var matchedIds = Object.create(null);
      var lastMatchedIdx = -1;
      for (var j0 = 0; j0 < containers.length; j0++) {
        var cont0 = containers[j0];
        if (!cont0 || (cont0.classList && (cont0.classList.contains('cn') || cont0.classList.contains('gn')))) { targets[j0] = { skip: true }; continue; }
        var attr0 = cont0.getAttribute('data-turn-id');
        var t0 = null, v0 = '';
        if (attr0 !== null && attr0 !== undefined) {
          var a0 = String(attr0);
          var mapped0 = sess.idMap[a0];
          if (mapped0 !== undefined && byTurn[mapped0]) { t0 = byTurn[mapped0]; v0 = 'alias'; }
          else if (byTurn[a0]) { t0 = byTurn[a0]; v0 = 'alias'; }
          if (!t0) {
            var um0 = a0.match(UUID_RE);
            if (um0) {
              var ut0 = sess.uuidMap[um0[0].toLowerCase()];
              if (ut0 !== undefined && byTurn[ut0]) { t0 = byTurn[ut0]; v0 = 'uuid'; }
            }
          }
        }
        targets[j0] = { target: t0, via: v0 };
        if (t0) { matchedIds[t0.turnId] = true; lastMatchedIdx = j0; }
      }

      // 第二遍：只对尾部未匹配容器按"turns 尾部连续无 items 的新轮"对齐；
      // 新轮 items 到达后会走精确匹配，这里只覆盖"items 还没到"的新轮，
      // 且要求新轮数量与尾部容器数量完全相等，避免任何错位。
      var tail = [];
      for (var j1 = lastMatchedIdx + 1; j1 < containers.length; j1++) {
        if (targets[j1] && !targets[j1].skip && !targets[j1].target) tail.push(j1);
      }
      if (tail.length) {
        var newTurns = [];
        for (var ti = sum.turns.length - 1; ti >= 0; ti--) {
          var tr = sum.turns[ti];
          if (matchedIds[tr.turnId]) break;
          var trObj = sess.turns[tr.turnId];
          if (trObj && trObj._itemsSample) break;
          newTurns.unshift(tr);
        }
        if (newTurns.length === tail.length) {
          for (var t2 = 0; t2 < tail.length; t2++) {
            var ut2 = newTurns[t2];
            targets[tail[t2]] = { target: ut2, via: 'order' };
            matchedIds[ut2.turnId] = true;
          }
        }
      }

      for (var j = 0; j < containers.length; j++) {
        var cont = containers[j];
        if (!cont || (cont.classList && (cont.classList.contains('cn') || cont.classList.contains('gn')))) continue;
        var attr = cont.getAttribute('data-turn-id');
        if (domSample.length < 6) domSample.push({ a: attr, cls: String(cont.className).slice(0, 60) });
        var mt = targets[j];
        var target = mt ? mt.target : null;
        var via = mt ? mt.via : '';
        var existing = findPill(cont);
        if (!target || (target.totalTok <= 0 && !target.finished)) {
          if (existing) {
            var boundTid = existing.getAttribute('data-kts-bound-turn');
            var boundSess = existing.getAttribute('data-kts-bound-sess');
            if ((boundSess && boundSess !== activeSessionId) || !boundTid || !byTurn[boundTid]) existing.remove();
          }
          continue;
        }
        if (via === 'alias') matchedByAlias++; else if (via === 'uuid') matchedByUuid++; else matchedByOrder++;

        if (!existing) {
          existing = document.createElement('div');
          existing.className = 'kts-pill';
          bindPillClick(existing);
          cont.appendChild(existing);
        }
        existing.setAttribute('data-kts-bound-turn', target.turnId);
        existing.setAttribute('data-kts-bound-sess', activeSessionId);
        var label = '⏱ 用量 ' + fmtCompact(target.totalTok) + ' tok · 用时 ' + (target.finished ? fmtDur(target.totalMs) : '进行中') + (target.cachePct !== null ? ' · 命中 ' + target.cachePct + '%' : '') + (target.startMs ? ' · ' + fmtClock(target.startMs) : '');
        if (existing.getAttribute('data-kts-label') !== label) { existing.textContent = label; existing.setAttribute('data-kts-label', label); }
      }

      var ctxPct = sum.contextTokens !== null && sum.contextLimit ? Math.round(sum.contextTokens / sum.contextLimit * 100) + '%' : '';
      var html = '<span class="kts-chip" data-kts-act="sess">⟳ ' + sum.rounds + ' 轮 ' + sum.steps + ' 步' + (sum.tps !== null ? ' · ' + Math.round(sum.tps) + ' tok/s' : '') + '</span>' +
        '<span class="kts-chip" data-kts-act="tok">⏱ ' + fmtCompact(sum.totalTok) + ' tok' + (sum.cachePct !== null ? ' · 缓存命中 ' + sum.cachePct + '%' : '') + '</span>' +
        (ctxPct ? '<span class="kts-chip" data-kts-act="ctx">◔ ' + ctxPct + '</span>' : '');

      var bar = document.querySelector('.kts-statusbar');
      if (!bar) { bar = document.createElement('div'); bar.className = 'kts-statusbar'; }
      var composerCard = document.querySelector('.composer-card');
      var composerHost = composerCard ? composerCard.parentElement : null;
      if (composerHost) {
        if (bar.parentElement !== composerHost || bar.previousElementSibling !== composerCard) {
          if (bar.parentElement) bar.remove();
          bar.style.position = ''; bar.style.bottom = ''; bar.style.right = ''; bar.style.zIndex = '';
          bar.style.background = ''; bar.style.borderRadius = '';
          composerHost.insertBefore(bar, composerCard.nextSibling);
        }
      } else if (!bar.parentElement) {
        var placed = false;
        var footer = document.querySelector('.composer-footer');
        if (footer && footer.parentElement) { footer.parentElement.insertBefore(bar, footer); placed = true; }
        if (!placed) {
          var ta = document.querySelector('textarea');
          if (ta) {
            var host = ta.parentElement;
            var boxEl = ta;
            for (var up = 0; up < 6 && host; up++, host = host.parentElement) {
              if (host.className && String(host.className).indexOf('composer') !== -1) { boxEl = host; break; }
              boxEl = host;
            }
            if (boxEl && boxEl.tagName && boxEl.tagName.toLowerCase() === 'textarea') boxEl = boxEl.parentElement || boxEl;
            if (boxEl && boxEl.parentElement) { boxEl.parentElement.insertBefore(bar, boxEl.nextSibling); placed = true; }
          }
        }
        if (!placed) {
          bar.style.position = 'fixed'; bar.style.bottom = '8px'; bar.style.right = '12px'; bar.style.zIndex = '9990';
          bar.style.background = 'rgba(255,255,255,0.92)'; bar.style.borderRadius = '8px';
          document.body.appendChild(bar);
        }
      }
      if (bar.getAttribute('data-kts-html') !== html) { bar.innerHTML = html; bar.setAttribute('data-kts-html', html); }
      bindBarClick(bar);

      try {
        var itemsSamples = [], allTurnIds = [], cnt = 0;
        for (var tk in sess.turns) {
          var tobj = sess.turns[tk];
          if (tobj._itemsSample && itemsSamples.length < 2) itemsSamples.push({ turn: tobj.turnId, items: tobj._itemsSample.map(function (x) { return { type: x.type, item_id: x.item_id }; }) });
          allTurnIds.push({ id: tobj.turnId, hasItems: !!tobj._itemsSample });
          if (++cnt >= 300) break;
        }
        var domIds = [];
        for (var dj = 0; dj < containers.length; dj++) domIds.push(String(containers[dj].getAttribute('data-turn-id')));
        var diagKey = 'kts-diag-' + String(activeSessionId).slice(0, 12);
        localStorage.setItem(diagKey, JSON.stringify({
          sessionId: activeSessionId, domActive: domActiveSession(), rounds: sum.rounds, steps: sum.steps, totalTok: sum.totalTok,
          cachePct: sum.cachePct, tps: sum.tps, aMsgCount: amsg.length, containers: containers.length,
          domIds: domIds, matchedByAlias: matchedByAlias, matchedByUuid: matchedByUuid, matchedByOrder: matchedByOrder,
          turnsSummary: allTurnIds.slice(-12), itemsSamples: itemsSamples,
          uuidKeys: Object.keys(sess.uuidMap).slice(0, 10), idMapKeys: Object.keys(sess.idMap).slice(0, 10),
          lastError: window.__ktsLastError || null, at: Date.now(),
        }));
      } catch (e) {}
    }

    function bindBarClick(bar) {
      if (bar._ktsClickBound) return;
      bar._ktsClickBound = true;
      bar.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var t = ev.target;
        while (t && t !== bar && !(t.getAttribute && t.getAttribute('data-kts-act'))) t = t.parentElement;
        if (!t || t === bar) return;
        var act = t.getAttribute('data-kts-act');
        var s = computeSummary(activeSessionId);
        if (act === 'sess') {
          showCard(t, '会话统计', [{ rows: [
            ['模型用时', fmtDur(s.modelMs)], ['工具调用用时', fmtDur(s.toolMs)],
            ['首 token 平均 (TTFT)', s.ttftAvgMs !== null ? (s.ttftAvgMs / 1000).toFixed(1) + '秒' : '-'],
            ['输出速度 (TPS)', s.tps !== null ? Math.round(s.tps) + ' tok/s' : '-'],
          ] }]);
        } else if (act === 'tok') {
          showCard(t, 'Token 用量', [{ rows: [
            ['总消耗', fmtInt(s.totalTok) + ' tok'], ['缓存命中', (s.cachePct !== null ? s.cachePct + '%' : '-')],
            ['未缓存输入', fmtInt(s.usage.inputOther) + ' tok'], ['缓存读取', fmtInt(s.usage.cacheRead) + ' tok'],
            ['输出', fmtInt(s.usage.output) + ' tok'],
          ] }]);
        } else {
          var pctStr = s.contextTokens !== null && s.contextLimit ? (s.contextTokens / s.contextLimit * 100).toFixed(1) + '%' : '-';
          showCard(t, '上下文占用', [{ rows: [
            ['当前上下文 Token', s.contextTokens !== null ? fmtInt(s.contextTokens) + ' tok' : '-'],
            ['上下文上限', s.contextLimit ? fmtInt(s.contextLimit) + ' tok' : '-'], ['占用比例', pctStr],
          ] }]);
        }
      });
    }

    var renderTimer = null;
    function scheduleRender() {
      if (renderTimer) return;
      renderTimer = setTimeout(function () { renderTimer = null; try { render(); } catch (e) { window.__ktsLastError = String(e && (e.stack || e)); } }, 500);
    }

    try {
      var st = document.createElement('style'); st.id = 'kts-style'; st.textContent = CSS;
      (document.head || document.documentElement).appendChild(st);
    } catch (e) {}

    var mo = new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        if (muts[i].addedNodes && muts[i].addedNodes.length) { scheduleRender(); break; }
      }
    });
    function startObs() {
      try { if (document.body) { mo.observe(document.body, { childList: true, subtree: true }); render(); } } catch (e) {}
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startObs); else startObs();
    document.addEventListener('click', function () { setTimeout(scheduleRender, 60); }, true);
    setInterval(scheduleRender, 3000);
  } catch (e) {
    // 补丁失败不影响界面运行
  }
})();
