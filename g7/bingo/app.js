/* 段考訂正賓果｜活動網頁
 * 路由：#/ 首頁、#/g/1~5 組別平板、#/board 戰況頁、#/result 結算、#/sheets 策略單（列印）
 * 所有狀態都由同一份事件紀錄（log）推算：本機模式存在 localStorage（同瀏覽器分頁同步），
 * 連線模式透過 Apps Script 共用（meta.api）。
 */
(function () {
  "use strict";
  var B = window.BINGO, META = B.meta;
  var GROUP_COLORS = ["", "var(--g1)", "var(--g2)", "var(--g3)", "var(--g4)", "var(--g5)"];
  var KEYS = ["A", "B", "C", "D"];
  var app = document.getElementById("app");

  // ---------- 班級 ----------
  var classNames = Object.keys(B.classes);
  var params = new URLSearchParams(location.search);
  var CLS = params.get("cls") || safeGet("bingo:cls") || B.meta.defaultClass || classNames[0];
  if (!B.classes[CLS]) CLS = B.meta.defaultClass || classNames[0];
  if (classNames.indexOf(CLS) < 0) CLS = classNames[0];
  function CLASS() { return B.classes[CLS]; }

  // ---------- 一鍵切換上課班級 ----------
  // 網址沒有指定 ?cls= 的裝置（組別平板、戰況頁、任務牆…）會跟著老師按的班級自動切換；
  // 學生個人訂正頁的網址帶 ?cls=，固定在自己的班級，不受影響。
  var FOLLOW = !params.get("cls"), CTLRUN = (META.run || "g7bingo") + "-ctl", CTLKEY = "bingo:ctl:" + CTLRUN;
  function applyCtl(c) {
    if (!c || !B.classes[c] || c === CLS) return;
    safeSet("bingo:cls", c);
    if (FOLLOW) location.reload();
  }
  function pollCtl() {
    if (!META.api) return applyCtl(safeGet(CTLKEY));
    fetch(META.api + "?run=" + encodeURIComponent(CTLRUN) + "&_=" + Date.now()).then(function (r) { return r.json(); }).then(function (d) {
      var c = null; (d.rows || []).forEach(function (row) { try { var o = JSON.parse(row.text); if (o.type === "class") c = o.cls; } catch (e) {} });
      applyCtl(c);
    }).catch(function () {});
  }
  function setClass(c) {
    var go = function () { safeSet("bingo:cls", c); location.href = location.pathname + location.hash; };
    if (!META.api) { safeSet(CTLKEY, c); return go(); }
    fetch(META.api, { method: "POST", body: JSON.stringify({ run: CTLRUN, seat: "T", role: "bingo", kind: "ev", text: JSON.stringify({ type: "class", cls: c, t: Date.now() }), t: Date.now() }) })
      .then(go, function () { alert("網路連線失敗，請再按一次"); });
  }
  function clsSwitch() {
    return '<span class="clsw noprint">上課班級：' + classNames.slice().sort().map(function (c) {
      return '<button class="' + (c === CLS ? "" : "ghost") + '" data-cls="' + c + '">' + c + "</button>";
    }).join("") + "</span>";
  }
  function bindClsSwitch() {
    document.querySelectorAll("[data-cls]").forEach(function (b) {
      b.onclick = function () { if (b.dataset.cls !== CLS || !FOLLOW) { b.textContent = "切換中…"; setClass(b.dataset.cls); } };
    });
  }
  if (FOLLOW) { setTimeout(pollCtl, 800); setInterval(pollCtl, 4000); window.addEventListener("storage", function (e) { if (e.key === CTLKEY) applyCtl(e.newValue); }); }

  // ---------- 賓果板配置：錯誤率最高的題目放在能連最多線的格子 ----------
  var LINES = [];
  for (var r = 0; r < 5; r++) LINES.push([0, 1, 2, 3, 4].map(function (c) { return r * 5 + c; }));
  for (var c = 0; c < 5; c++) LINES.push([0, 1, 2, 3, 4].map(function (r2) { return r2 * 5 + c; }));
  LINES.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);
  function lineCount(pos) { return LINES.filter(function (l) { return l.indexOf(pos) >= 0; }).length; }
  var POS_ORDER = [];
  for (var p = 0; p < 25; p++) POS_ORDER.push(p);
  // 中心(4 條) → 對角線(3 條) → 其他(2 條)；同層由外而內、由上而下
  POS_ORDER.sort(function (a, b) { return lineCount(b) - lineCount(a) || a - b; });
  var ranked = B.items.slice().sort(function (a, b) {
    var ea = a.errRate == null ? -1 : a.errRate, eb = b.errRate == null ? -1 : b.errRate;
    return eb - ea || a.examNo - b.examNo;
  }).slice(0, 25);
  var LAYOUT = new Array(25); // pos -> item
  ranked.forEach(function (it, i) { LAYOUT[POS_ORDER[i]] = it; });
  function itemAt(pos) { return LAYOUT[pos]; }
  function isHot(pos) { return lineCount(pos) >= 3; }
  function rateText(it) { return it.errRate == null ? "待讀卡資料" : "答對率 " + Math.round((1 - it.errRate) * 100) + "%"; }

  // ---------- 事件紀錄（Store） ----------
  // 連線模式：沿用 SciQuest 任務牆的 Apps Script（每列 run／seat／role／kind／text），以 run 區分班級與活動。
  //   kind "ev"    → 遊戲事件（phase、active、attempt、reset、groups），text 為 JSON
  //   kind "fix"   → 任務牆貼文 {no, cause, fix}
  //   kind "react" → 👍／❓ {to, no, v}
  // 本機模式（未設定 meta.api）：存在 localStorage，同一台電腦的分頁會同步，方便預覽。
  var RUN = (META.run || "g7bingo") + "-" + CLS;
  var Store = (function () {
    var key = "bingo:raw:" + RUN, raw = [], pending = [], listeners = [], api = META.api, bc = null, mem = false, last = "";
    function emit() { listeners.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } }); }
    function loadLocal() {
      var r = safeGet(key);
      if (r === null && !storageOK()) { mem = true; return; }
      try { raw = r ? JSON.parse(r) : []; } catch (e) { raw = []; }
    }
    function saveLocal() { if (!mem) safeSet(key, JSON.stringify(raw)); if (bc) try { bc.postMessage("x"); } catch (e) {} }
    function rowToEv(r) {
      var o; try { o = JSON.parse(r.text); } catch (e) { return null; }
      if (r.kind === "ev") return o;
      if (r.kind === "fix" || r.kind === "react") { o.type = r.kind; o.seat = String(r.seat); return o; }
      return null;
    }
    if (!api) {
      loadLocal();
      try { bc = new BroadcastChannel("bingo-" + RUN); bc.onmessage = function () { loadLocal(); emit(); }; } catch (e) {}
      window.addEventListener("storage", function (e) { if (e.key === key) { loadLocal(); emit(); } });
    } else {
      poll(); setInterval(poll, META.pollMs || 2500);
    }
    var polling = false;
    function poll() {
      if (polling) return; polling = true;
      fetch(api + "?run=" + encodeURIComponent(RUN) + "&_=" + Date.now())
        .then(function (r) { return r.json(); })
        .then(function (d) {
          polling = false;
          var rows = d.rows || [], sig = rows.length + ":" + (rows.length ? JSON.stringify(rows[rows.length - 1]) : "");
          raw = rows.map(rowToEv).filter(Boolean);
          var ids = {}; raw.forEach(function (e) { if (e.id) ids[e.id] = 1; });
          var before = pending.length;
          pending = pending.filter(function (e) { return !ids[e.id] && Date.now() - e.t < 30000; });
          if (sig !== last || before !== pending.length) { last = sig; emit(); }
        }).catch(function () { polling = false; });
    }
    function all() { return api ? raw.concat(pending) : raw; }
    function push(ev) {
      ev.t = Date.now(); ev.id = ev.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
      var check = validateServerSide(game(), ev);
      if (check) return Promise.resolve({ ok: false, error: check });
      if (!api) { raw.push(ev); saveLocal(); emit(); return Promise.resolve({ ok: true }); }
      var kind = ev.type === "fix" || ev.type === "react" ? ev.type : "ev";
      var body = kind === "ev" ? ev : (function () { var o = {}; Object.keys(ev).forEach(function (k) { if (k !== "type" && k !== "seat") o[k] = ev[k]; }); return o; })();
      var row = { run: RUN, seat: ev.seat || "T", role: kind === "ev" ? "bingo" : "std", kind: kind, text: JSON.stringify(body), t: ev.t };
      pending.push(ev); emit();
      return fetch(api, { method: "POST", body: JSON.stringify(row) })
        .then(function () { setTimeout(poll, 300); return { ok: true }; })
        .catch(function () { pending = pending.filter(function (e) { return e !== ev; }); emit(); return { ok: false, error: "網路連線失敗，請再按一次" }; });
    }
    // 遊戲事件：最後一次 reset 之後的 phase／active／attempt
    function game() {
      var A = all(), out = [];
      A.forEach(function (e) { if (e.type === "reset") out = []; else if (e.type === "phase" || e.type === "active" || e.type === "attempt") out.push(e); });
      return out;
    }
    return {
      get: game, all: all, push: push, poll: poll,
      on: function (fn) { listeners.push(fn); },
      mode: function () { return api ? "連線模式" : (mem ? "示範模式（不保存）" : "本機示範模式"); }
    };
  })();

  // 分組：老師在「分組設定」存的最新一筆；沒有就用資料檔的暫定分組
  function GROUPS() {
    var g = null; Store.all().forEach(function (e) { if (e.type === "groups") g = e.groups; });
    return g || CLASS().groups;
  }
  function REVIEWERS() {
    var r = null; Store.all().forEach(function (e) { if (e.type === "groups" && e.reviewers) r = e.reviewers; });
    return r || CLASS().reviewers || [];
  }
  function isReviewer(seat) { return REVIEWERS().indexOf(seat) >= 0; }
  function verdicts(no) {
    var m = {}; Store.all().forEach(function (e) { if (e.type === "react" && e.no === no && (e.v === "ok" || e.v === "bad") && isReviewer(e.seat)) m[e.to] = e; });
    return m;
  }
  // 任務牆：每位同學每題只算最後一則
  function wallPosts(no) {
    var m = {}; Store.all().forEach(function (e) { if (e.type === "fix" && (no == null || e.no === no)) m[e.seat + ":" + e.no] = e; });
    return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return (+a.seat) - (+b.seat); });
  }
  function hasPosted(seat, no) { return Store.all().some(function (e) { return e.type === "fix" && e.seat === seat && e.no === no; }); }
  function reactions(no) {
    var m = {}; Store.all().forEach(function (e) { if (e.type === "react" && e.no === no) m[e.seat + ">" + e.to] = e; });
    var c = {}; Object.keys(m).forEach(function (k) { var o = m[k]; c[o.to] = c[o.to] || { agree: 0, ask: 0 }; if (o.v in c[o.to]) c[o.to][o.v]++; });
    return c;
  }

  // 與 Apps Script 相同的格子檢查（避免兩人同時搶同一格）
  function validateServerSide(log, ev) {
    if (ev.type !== "active" && ev.type !== "attempt") return null;
    var st = derive(log);
    if (ev.type === "active") {
      if (st.phase !== "members") return "現在不是組員輪";
      if ((st.groups[ev.g].seatShots[ev.seat] || 0) >= META.memberShots) return "這位同學已經答完 " + META.memberShots + " 題，請換其他組員";
      return null;
    }
    if (ev.type !== "attempt") return null;
    if (!canPlay(st)) return "現在不能作答（時間到或尚未開始）";
    if ((st.phase === "sprint") !== (ev.role === "組長")) return "這個階段不是你上場";
    var cell = st.groups[ev.g].cells[ev.pos];
    if (cell.own) return "這一格已經佔領了";
    if (cell.dead) return "這一格已經封死了";
    if (ev.role === "組員" && (CLASS().wrong[ev.seat] || []).indexOf(ev.examNo) < 0) return "這一題不是這位同學段考答錯的題";
    if (ev.role === "組員" && !hasPosted(ev.seat, ev.examNo)) return "這一題還沒貼到任務牆，先用自己的平板訂正、貼上任務牆";
    if (ev.role === "組員" && (st.groups[ev.g].seatShots[ev.seat] || 0) >= META.memberShots) return "這位同學已經答完 " + META.memberShots + " 題";
    if (ev.role === "組長" && st.groups[ev.g].leaderShots >= META.leaderShots) return "組長已經用完 " + META.leaderShots + " 次";
    return null;
  }

  // ---------- 由事件推算狀態 ----------
  function derive(log) {
    var st = { phase: "idle", endAt: 0, groups: {} };
    GROUPS().forEach(function (g) {
      var cells = [];
      for (var i = 0; i < 25; i++) cells.push({ own: false, wrong: 0, dead: false, tries: [] });
      st.groups[g.id] = { cells: cells, seatShots: {}, leaderShots: 0, active: null };
    });
    log.forEach(function (ev) {
      if (ev.type === "phase") { st.phase = ev.phase; st.endAt = ev.endAt || 0; Object.keys(st.groups).forEach(function (k) { st.groups[k].active = null; }); }
      if (ev.type === "active" && st.groups[ev.g]) st.groups[ev.g].active = ev.seat;
      if (ev.type === "attempt") {
        var G = st.groups[ev.g]; if (!G) return;
        var cell = G.cells[ev.pos];
        cell.tries.push(ev);
        if (ev.ok) cell.own = true; else { cell.wrong++; if (cell.wrong >= 2) cell.dead = true; }
        if (ev.role === "組長") G.leaderShots++; else {
          G.seatShots[ev.seat] = (G.seatShots[ev.seat] || 0) + 1;
          if (G.seatShots[ev.seat] >= META.memberShots && G.active === ev.seat) G.active = null; // 答滿就鎖住，強迫換人
        }
      }
    });
    Object.keys(st.groups).forEach(function (k) {
      var G = st.groups[k];
      G.cellsOwned = G.cells.filter(function (x) { return x.own; }).length;
      G.lines = LINES.filter(function (l) { return l.every(function (pos) { return G.cells[pos].own; }); }).length;
      G.score = G.cellsOwned + G.lines * META.lineBonus;
    });
    return st;
  }
  function timeLeft(st) { return st.endAt ? Math.max(0, st.endAt - Date.now()) : 0; }
  function fmt(ms) { var s = Math.ceil(ms / 1000), m = Math.floor(s / 60); s = s % 60; return m + ":" + (s < 10 ? "0" : "") + s; }
  function phaseName(ph) { return { idle: "等待開始", members: "第二關・組員輪", sprint: "第三關・組長衝刺", ended: "已結束" }[ph] || ph; }
  function canPlay(st) { return (st.phase === "members" || st.phase === "sprint") && timeLeft(st) > 0; }

  // ---------- 路由 ----------
  function route() {
    var h = location.hash.replace(/^#\/?/, "");
    var parts = h.split("/");
    closeModal();
    if (parts[0] === "g" && parts[1]) return viewTablet(+parts[1]);
    if (parts[0] === "board") return viewBoard();
    if (parts[0] === "flow") return viewFlow();
    if (parts[0] === "result") return viewResult();
    if (parts[0] === "sheets") return viewSheets();
    if (parts[0] === "me") return viewMe(parts[1] ? +parts[1] : null);
    if (parts[0] === "wall") return viewWall(parts[1] ? +parts[1] : null);
    if (parts[0] === "setup") return viewSetup();
    return viewHome();
  }
  window.addEventListener("hashchange", route);
  var rerender = null;
  Store.on(function () { if (rerender) rerender(); });
  var wasPlaying = null, lastPhase = null;
  // 時間到：全螢幕閃爍提示（戰況頁、流程頁、平板都會出現）
  function flashTimeUp(msg) {
    var old = document.getElementById("flash"); if (old) old.remove();
    var d = document.createElement("div"); d.id = "flash"; d.className = "flash"; d.innerHTML = "<b>" + esc(msg) + "</b><small>點一下關閉</small>";
    d.onclick = function () { d.remove(); }; document.body.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.remove(); }, 8000);
  }
  setInterval(function () {
    var st = derive(Store.get()), playing = canPlay(st);
    document.querySelectorAll("[data-timer]").forEach(function (e) { e.textContent = st.endAt ? fmt(timeLeft(st)) : "--:--"; });
    if (wasPlaying !== null && playing !== wasPlaying && rerender) rerender(); // 時間到時鎖住格子
    if (lastPhase !== null && st.phase !== lastPhase && (lastPhase === "members" || lastPhase === "sprint") && /^#\/(flow|board)/.test(location.hash)) flashTimeUp(lastPhase === "members" ? "組員輪時間到！換組長衝刺" : "時間到！停止作答");
    lastPhase = st.phase;
    wasPlaying = playing;
    autoAdvance(st);
  }, 500);

  // 只有戰況頁（老師電腦）負責自動換關：組員輪時間到 → 組長衝刺；衝刺時間到 → 結算
  var advancing = false;
  function autoAdvance(st) {
    if (location.hash.indexOf("#/board") !== 0 || advancing || !st.endAt || timeLeft(st) > 0) return;
    var next = st.phase === "members" ? { type: "phase", phase: "sprint", endAt: Date.now() + META.sprintMinutes * 60000 }
      : st.phase === "sprint" ? { type: "phase", phase: "ended", endAt: 0 } : null;
    if (!next) return;
    advancing = true;
    Store.push(next).then(function () {
      advancing = false;
      if (next.phase === "ended") location.hash = "#/result";
    });
  }

  function trialBadge() {
    var miss = GROUPS().filter(function (g) { return !g.members.length; }).map(function (g) { return g.id; });
    return miss.length ? '<span class="pill trial">第 ' + miss.join("、") + " 組還沒有名單（請到「分組設定」輸入）</span>" : "";
  }
  function navBar() {
    var g = GROUPS().map(function (x) { return '<a href="#/g/' + x.id + '">第' + x.id + '組</a>'; }).join("");
    return '<div class="nav noprint"><a href="#/">首頁</a><a href="#/me">個人訂正</a>' + g + '<a href="#/flow">流程頁</a><a href="#/board">戰況頁</a><a href="#/wall">任務牆</a><a href="#/result">結算</a><a href="#/sheets">策略單</a><a href="#/setup">分組</a></div>';
  }

  // ---------- 首頁 ----------
  function viewHome() {
    rerender = null;
    var clsSel = classNames.length > 1 ? '<label>班級 <select id="cls">' + classNames.map(function (n) { return "<option" + (n === CLS ? " selected" : "") + ">" + esc(n) + "</option>"; }).join("") + "</select></label>" : '<span class="pill">' + esc(CLS) + "</span>";
    app.innerHTML = '<div class="wrap"><div class="top"><h1>' + esc(META.title) + "</h1>" + trialBadge() + clsSel + '<span class="pill">' + Store.mode() + "</span></div>" +
      '<p class="muted">各組平板打開自己的組別；老師電腦開「戰況頁」投影到第二個螢幕。</p>' +
      '<div class="home-grid">' + GROUPS().map(function (g) {
        return '<a href="#/g/' + g.id + '" style="border-color:' + GROUP_COLORS[g.id] + '"><b style="color:' + GROUP_COLORS[g.id] + '">第 ' + g.id + " 組平板</b>" + g.members.map(function (m) { return m.role + " " + m.seat; }).join("、") + "</a>";
      }).join("") +
      '<a href="#/me" style="border-color:#1E2630"><b>📝 個人訂正（學生自己的平板）</b>選座號 → 和 e度 訂正錯題 → 貼到任務牆</a>' +
      '<a href="#/flow"><b>流程頁（投影）</b>目前在做什麼：給學生和觀課老師看</a>' +
      '<a href="#/board"><b>戰況頁</b>老師控制：開始挑戰（自動計時）</a>' +
      '<a href="#/wall"><b>任務牆・待導學</b>各題訂正貼文、需要導學的題目</a>' +
      '<a href="#/setup"><b>分組設定</b>輸入各組顧問、組長、組員座號</a>' +
      '<a href="#/result"><b>結算・失守格救援</b>最多人答錯的格子與答對的同學</a>' +
      '<a href="#/sheets"><b>各組策略單</b>列印用，每組一張 A4</a></div></div>';
    var sel = document.getElementById("cls");
    if (sel) sel.onchange = function () { safeSet("bingo:cls", sel.value); location.search = "?cls=" + encodeURIComponent(sel.value); };
  }

  // ---------- 組別平板 ----------
  function viewTablet(gid) {
    var group = GROUPS().filter(function (g) { return g.id === gid; })[0];
    if (!group) { app.innerHTML = '<div class="wrap">找不到第 ' + gid + " 組</div>"; return; }
    var color = GROUP_COLORS[gid];
    rerender = draw;
    draw();
    function draw() {
      if (document.querySelector(".modal")) return; // 作答中不重畫
      var st = derive(Store.get()), G = st.groups[gid];
      var leader = group.members.filter(function (m) { return m.role === "組長"; })[0];
      var members = group.members.filter(function (m) { return m.role === "組員"; });
      var playing = canPlay(st);
      var act = st.phase === "sprint" ? (leader ? leader.seat : null) : G.active;
      var canSet = act && st.phase === "members" ? (CLASS().wrong[act] || []) : null;
      var msg = !playing ? (st.phase === "ended" ? "比賽結束！看大螢幕結算。" : st.phase === "idle" ? "等老師按開始。先決定第一位上場的組員！" : "時間到！停止作答。")
        : st.phase === "members" ? (act ? "上場中：組員 " + act + "（已答 " + (G.seatShots[act] || 0) + "/" + META.memberShots + "）— 黃框是你可以打的題；灰色「先貼任務牆」的題，要先用自己的平板貼完才能打。" : "請先在右邊選「誰上場」。每人最多 " + META.memberShots + " 題，答滿會自動鎖住、換下一位。")
        : "組長衝刺：組長選最有利的格子，連打 " + META.leaderShots + " 題！";
      app.innerHTML = '<div class="wrap">' + navBar() +
        '<div class="tab-head"><span class="gname" style="background:' + color + '">' + CLS + ' 第 ' + gid + ' 組</span><span class="pill">' + phaseName(st.phase) + "</span>" + trialBadge() + '<span class="timer" data-timer>' + (st.endAt ? fmt(timeLeft(st)) : "--:--") + "</span></div>" +
        '<div class="banner">' + msg + "</div>" +
        '<div class="tab-main"><div class="board">' + LAYOUT.map(function (it, pos) { return cellHTML(it, pos, G.cells[pos], color, playing && !!act, canSet, act); }).join("") + "</div>" +
        '<div class="side">' + (st.phase === "members" ? '<h3>誰上場？</h3><div class="who-btns">' + members.map(function (m) {
          var used = G.seatShots[m.seat] || 0, full = used >= META.memberShots;
          return '<button class="' + (m.seat === act ? "on" : "ghost") + '" data-seat="' + m.seat + '"' + (full || !playing ? " disabled" : "") + ">" + m.seat + " 號<small>" + (full ? "已答滿" : "已答 " + used + "/" + META.memberShots) + "</small></button>";
        }).join("") + "</div>" : "") +
        '<h3>本組分數</h3><div class="score-big">' + G.score + ' <span style="font-size:18px" class="muted">分</span></div>' +
        '<p class="muted" style="margin:6px 0 12px">佔領 ' + G.cellsOwned + " 格・連線 " + G.lines + " 條（每條 +" + META.lineBonus + "）</p>" +
        '<h3>還可以答幾題</h3><div class="rows">' + members.map(function (m) {
          return "<div><span>組員 " + m.seat + "</span><b>" + (META.memberShots - (G.seatShots[m.seat] || 0)) + " 題</b></div>";
        }).join("") + (leader ? "<div><span>組長 " + leader.seat + "（衝刺）</span><b>" + (META.leaderShots - G.leaderShots) + " 題</b></div>" : "") + "</div>" +
        '<h3 style="margin-top:14px">格子說明</h3><p class="muted" style="font-size:14px;line-height:1.7;margin:0">🔥 熱門格：能連的線最多<br>斜線格：答錯一次，還能補救（會換另一題）<br>深色格：答錯兩次，封死</p></div></div></div>';
      app.querySelectorAll(".cell.pick").forEach(function (el) { el.onclick = function () { startAttempt(group, +el.dataset.pos, act); }; });
      app.querySelectorAll("[data-seat]").forEach(function (b) {
        b.onclick = function () {
          if (b.dataset.seat === act) return;
          Store.push({ type: "active", g: gid, seat: b.dataset.seat }).then(function (res) { if (res && res.ok === false) alert(res.error); });
        };
      });
    }
  }
  function cellHTML(it, pos, cell, color, playing, canSet, seat) {
    var cls = "cell" + (isHot(pos) ? " hot" : "") + (cell.own ? " own" : cell.dead ? " dead" : cell.wrong ? " x1" : "");
    var mine = !canSet || canSet.indexOf(it.examNo) >= 0;
    var posted = !canSet || hasPosted(seat, it.examNo);
    var pick = playing && !cell.own && !cell.dead && mine && posted;
    var locked = playing && canSet && mine && !posted && !cell.own && !cell.dead;
    if (playing && canSet && !cell.own && !cell.dead) cls += !mine ? " off" : posted ? " can" : " lock";
    var sub = cell.own ? "佔領" : cell.dead ? "封死" : locked ? "先貼任務牆" : cell.wrong ? "可補救" : esc(it.unit);
    return '<div class="' + cls + (pick ? " pick" : "") + '" data-pos="' + pos + '"' + (cell.own ? ' style="background:' + color + '"' : "") + '><span class="no">' + it.examNo + '</span><span class="sub">' + sub + "</span></div>";
  }

  // 作答流程：上場者（組員輪＝目前選定的組員；衝刺＝組長）→ 仿題 → 結果
  function startAttempt(group, pos, seat) {
    var st = derive(Store.get()), it = itemAt(pos), G = st.groups[group.id];
    var phase = st.phase;
    if (!seat) return;
    showQuestion();
    function showQuestion() {
      var seen = G.cells[pos].tries.map(function (t) { return t.v; });
      var pool = it.variants.map(function (_, i) { return i; }).filter(function (i) { return seen.indexOf(i) < 0; });
      if (!pool.length) pool = it.variants.map(function (_, i) { return i; });
      var v = pool[Math.floor(Math.random() * pool.length)], q = it.variants[v];
      openModal('<h2>第 ' + it.examNo + " 題・仿題 <span class=\"pill\">" + esc(it.unit) + "</span></h2>" + questionHTML(q) +
        '<div class="opts">' + q.opts.map(function (o, i) { return '<button class="opt" data-i="' + i + '"><span class="k">' + KEYS[i] + "</span>" + esc(o) + "</button>"; }).join("") + "</div>");
      document.querySelectorAll(".opt").forEach(function (b) {
        b.onclick = function () {
          document.querySelectorAll(".opt").forEach(function (x) { x.disabled = true; });
          var pick = +b.dataset.i, ok = pick === q.ans;
          Store.push({ type: "attempt", g: group.id, pos: pos, examNo: it.examNo, seat: seat, role: phase === "sprint" ? "組長" : "組員", ok: ok, v: v, pick: pick })
            .then(function (res) {
              if (!res.ok) { openModal('<h2>沒有送出</h2><p class="q">' + esc(res.error || "請再試一次") + '</p><div class="actions"><button id="x">回到賓果板</button></div>'); document.getElementById("x").onclick = closeAndDraw; return; }
              showResult(ok, pick, q);
            });
        };
      });
    }
    function showResult(ok, pick, q) {
      var after = derive(Store.get()).groups[group.id].cells[pos];
      var line = ok ? '<div class="result-ok">答對！佔領第 ' + it.examNo + " 題</div>"
        : after.dead ? '<div class="result-no">答錯，這一格封死了</div>' : '<div class="result-no">答錯，這一格還能補救一次</div>';
      openModal(line + questionHTML(q) + '<div class="opts">' + q.opts.map(function (o, i) {
        var c = i === q.ans && ok ? " right" : i === pick && !ok ? " wrongpick" : "";
        return '<div class="opt' + c + '"><span class="k">' + KEYS[i] + "</span>" + esc(o) + "</div>";
      }).join("") + "</div>" +
        (ok ? '<div class="concept">觀念：' + esc(it.concept) + "</div>" : '<div class="concept">回去看講義' + (it.page ? " " + esc(it.page) : "") + "的訂正欄，再想一次這題的觀念。</div>") +
        '<div class="actions"><button id="next">' + nextLabel() + "</button></div>");
      document.getElementById("next").onclick = closeAndDraw;
    }
    function nextLabel() {
      var G2 = derive(Store.get()).groups[group.id];
      if (phase === "sprint") return G2.leaderShots >= META.leaderShots ? "組長衝刺結束" : "繼續衝刺";
      return (G2.seatShots[seat] || 0) >= META.memberShots ? "已答滿 " + META.memberShots + " 題，換下一位" : "回到賓果板";
    }
  }
  function questionHTML(q) {
    var t = q.table ? '<table class="qt"><tr>' + q.table.head.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") + "</tr>" +
      q.table.rows.map(function (r) { return "<tr>" + r.map(function (c) { return "<td>" + esc(c) + "</td>"; }).join("") + "</tr>"; }).join("") + "</table>" : "";
    return '<div class="q">' + esc(q.q) + "</div>" + t;
  }


  // ---------- 流程頁（投影：學生現在要做／給觀課老師） ----------
  var FLOW = [
    { n: "開場", m: 6, d: ["看策略單：確認自己的組別、角色和要訂正的題目", "顧問帶本組分工：誰先訂正哪幾題"],
      o: "分組沿用第二次段考期間的組別，每組有顧問、組長、組員。賓果盤是 704、705 錯誤率最高的 25 題；組員只能打自己答錯、而且已經訂正的題，訂正是得分的前提。" },
    { n: "e度 訂正", m: 17, d: ["打開「個人訂正」，點一題 → 按「複製」", "貼到 e度，說出當時為什麼這樣選", "把【訂正紀錄】貼回任務牆", "顧問教本組多人錯的題；審查官審查任務牆貼文"],
      o: "e度 不直接給答案：先問學生為什麼這樣選，再請他翻講義核對，最後一起判斷錯因（觀念錯、名詞混淆、讀題讀圖錯、粗心、猜的）。學生的原話保留在任務牆。沒有配組的顧問擔任審查官，用 ✓／❓ 檢查同學的訂正。", tab: "prog" },
    { n: "就位", m: 1, d: ["拿起比賽平板", "決定第一位上場的組員"],
      o: "每組一台比賽平板；學生自己的平板仍可以看任務牆。" },
    { n: "組員輪", m: 0, game: "members", d: ["組員輪流上場，每人最多 4 題，答滿自動換人", "只能打自己答錯、而且已貼任務牆的題", "答錯一次可以補救，再錯就封格"],
      o: "系統依讀卡資料鎖題：沒訂正就不能打。出的是仿題而不是原題，檢驗學生是否真的懂。時間到自動進入組長衝刺。" },
    { n: "組長衝刺", m: 0, game: "sprint", d: ["組長連打 4 題，任選本組未佔、未封的格子", "目標：連成線！"],
      o: "組長可以打不是自己錯的題，負責補線。3 位組員各 4 題，加上組長 4 題，共 16 格，剛好可以連成 5 條線，連成 5 條線加送一次扭蛋。" },
    { n: "失守格救援", m: 6, d: ["看大螢幕：失守最多的格子", "答對的同學上台說明怎麼想", "全班沒人答對的題：聽老師導學"],
      o: "由答對的同學說明，取代老師直接講解；任務牆上的訂正紀錄可以作為說明的依據。審查官標 ❓ 的題目也列在待導學。" },
    { n: "公布名次", m: 3, d: ["公布名次（同分比連線數）", "獲勝組抽扭蛋；連成 5 條線的組加送一次"],
      o: "課後下載 e度 對話紀錄，統計錯因並保留學生原話，作為自然領域會議試題檢討的資料。" }
  ];
  FLOW[3].m = META.memberMinutes; FLOW[4].m = META.sprintMinutes;
  var fl = { cur: +(safeGet("bingo:flow:" + CLS) || 0), endAt: 0, pausedLeft: FLOW[0].m * 60000, running: false, tab: "now", lastGame: null };
  function viewFlow() {
    rerender = draw; draw();
    function syncGame(st) {
      var g = st.phase;
      if (g !== fl.lastGame) {
        if (g === "members") fl.cur = 3; else if (g === "sprint") fl.cur = 4;
        else if (g === "ended" && (fl.lastGame === "members" || fl.lastGame === "sprint")) { fl.cur = 5; startStage(5); }
        fl.lastGame = g; safeSet("bingo:flow:" + CLS, fl.cur);
      }
    }
    function left(st) {
      var S = FLOW[fl.cur];
      if (S.game) return st.phase === S.game && st.endAt ? st.endAt - Date.now() : S.m * 60000;
      return fl.running ? fl.endAt - Date.now() : fl.pausedLeft;
    }
    function startStage(i) { fl.cur = i; fl.pausedLeft = FLOW[i].m * 60000; fl.endAt = Date.now() + fl.pausedLeft; fl.running = !FLOW[i].game; fl.tab = FLOW[i].tab || "now"; safeSet("bingo:flow:" + CLS, i); }
    function draw() {
      var st = derive(Store.get()); syncGame(st);
      var S = FLOW[fl.cur];
      app.innerHTML = '<div class="wrap flowp" style="max-width:1700px">' + navBar() +
        '<div class="top"><h1>' + CLS + ' 班・段考訂正賓果</h1>' + clsSwitch() +
        '<span class="ftimer" id="ft" style="margin-left:auto"></span>' +
        (S.game ? (st.phase === "idle" && S.game === "members" ? '<button id="fgo">開始挑戰（自動計時）</button>' : '<span class="pill">' + phaseName(st.phase) + "・自動計時</span>")
          : '<button id="fplay">' + (fl.running ? "暫停" : "開始") + '</button><button class="ghost" id="fplus">＋1 分</button>') + "</div>" +
        '<div class="flowbar">' + FLOW.map(function (x, i) {
          return '<button class="fnode' + (i === fl.cur ? " now" : i < fl.cur ? " done" : "") + (x.game ? " game" : "") + '" data-i="' + i + '"><b>' + x.n + "</b><small>" + x.m + " 分" + (x.game ? "・自動" : "") + "</small></button>";
        }).join("") + "</div>" +
        '<div class="ftabs"><button class="' + (fl.tab === "now" ? "" : "ghost") + '" data-t="now">學生現在要做</button><button class="' + (fl.tab === "prog" ? "" : "ghost") + '" data-t="prog">訂正進度</button>' +
        '<a class="ghostlink" href="#/result">結算・失守格 →</a><a class="ghostlink" href="#/wall">任務牆・待導學 →</a></div>' +
        '<div class="fpanel">' + (fl.tab === "prog" ? progHTML() :
          '<div class="kick">' + S.n + '・學生現在要做</div><ol class="fdo">' + S.d.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ol>" +
          '<div class="fobs"><b>給觀課老師</b>' + esc(S.o) + "</div>") + "</div></div>";
      bindClsSwitch();
      app.querySelectorAll(".fnode").forEach(function (b) { b.onclick = function () { startStage(+b.dataset.i); draw(); }; });
      app.querySelectorAll("[data-t]").forEach(function (b) { b.onclick = function () { fl.tab = b.dataset.t; draw(); }; });
      var pl = document.getElementById("fplay"), pu = document.getElementById("fplus"), go = document.getElementById("fgo");
      if (pl) pl.onclick = function () { if (fl.running) { fl.pausedLeft = fl.endAt - Date.now(); fl.running = false; } else { fl.endAt = Date.now() + fl.pausedLeft; fl.running = true; } draw(); };
      if (pu) pu.onclick = function () { if (fl.running) fl.endAt += 60000; else fl.pausedLeft += 60000; tickFlow(); };
      if (go) go.onclick = function () { Store.push({ type: "phase", phase: "members", endAt: Date.now() + META.memberMinutes * 60000 }); };
      tickFlow();
    }
    function tickFlow() {
      var el = document.getElementById("ft"); if (!el) return;
      var st = derive(Store.get()), ms = left(st), over = ms <= 0;
      var s = Math.ceil(Math.abs(ms) / 1000);
      el.textContent = (over && ms < 0 ? "-" : "") + Math.floor(s / 60) + ":" + ("0" + s % 60).slice(-2);
      var alarm = over && (FLOW[fl.cur].game ? false : fl.running);
      if (alarm && fl.flashed !== fl.cur + ":" + fl.endAt) { fl.flashed = fl.cur + ":" + fl.endAt; flashTimeUp(FLOW[fl.cur].n + " 時間到！"); }
      document.querySelector(".flowp").classList.toggle("alarm", alarm);
      el.classList.toggle("warn", !over && ms <= 60000 && (fl.running || FLOW[fl.cur].game && st.phase === FLOW[fl.cur].game));
      if (st.phase !== fl.lastGame) draw();
    }
    if (!window.__flowTick) window.__flowTick = setInterval(function () { if (location.hash.indexOf("#/flow") === 0) tickFlow(); }, 250);
  }
  function progHTML() {
    var W = CLASS().wrong || {}, seats = Object.keys(W).filter(function (k) { return W[k].length; });
    var done = seats.filter(function (k) { return W[k].every(function (n) { return hasPosted(k, n); }); }).length;
    var total = 0, posted = 0;
    var cells = LAYOUT.slice().sort(function (a, b) { return a.examNo - b.examNo; }).map(function (it) {
      var who = Object.keys(W).filter(function (k) { return W[k].indexOf(it.examNo) >= 0; });
      var p = who.filter(function (k) { return hasPosted(k, it.examNo); }).length, vd = verdicts(it.examNo);
      var bad = Object.keys(vd).filter(function (k) { return vd[k].v === "bad"; }).length, ok = Object.keys(vd).filter(function (k) { return vd[k].v === "ok"; }).length;
      total += who.length; posted += p;
      var pct = who.length ? p / who.length : 1;
      return '<a class="pcell" href="#/wall/' + it.examNo + '"><span class="no">' + it.examNo + '</span><span class="u">' + esc(it.unit) + '</span><span class="bar"><i style="width:' + Math.round(pct * 100) + '%"></i></span><span class="c">已訂正 ' + p + "/" + who.length + "</span>" +
        '<span class="c">審查 ✓' + ok + (bad ? ' <b class="bad">❓' + bad + "</b>" : "") + "</span></a>";
    }).join("");
    return '<div class="psum"><div><b>' + posted + "</b> / " + total + "<small>則錯題已貼任務牆</small></div><div><b>" + done + "</b> / " + seats.length + "<small>位同學訂正完所有盤上錯題</small></div></div>" +
      '<div class="pgrid">' + cells + "</div>";
  }

  // ---------- 戰況頁 ----------
  function viewBoard() {
    rerender = draw; draw();
    function draw() {
      var st = derive(Store.get());
      var groups = GROUPS(), best = Math.max.apply(null, groups.map(function (g) { return st.groups[g.id].score; }));
      app.innerHTML = '<div class="wrap" style="max-width:1600px">' + navBar() +
        '<div class="top"><h1>' + CLS + " 班・" + esc(META.title) + '</h1><span class="pill">' + phaseName(st.phase) + "</span>" + trialBadge() + clsSwitch() +
        '<span class="timer bigtimer" data-timer style="margin-left:auto">' + (st.endAt ? fmt(timeLeft(st)) : "--:--") + "</span></div>" +
        '<div class="ctrl noprint" style="margin-bottom:14px">' +
        (st.phase === "idle" ? '<button id="b-mem">開始挑戰（組員輪 ' + META.memberMinutes + ' 分 → 組長衝刺 ' + META.sprintMinutes + ' 分，自動計時）</button>' :
          '<span class="pill">' + (st.phase === "ended" ? "挑戰結束，已進入結算" : "倒數中：時間到會自動進入下一關／結算") + "</span>") +
        (st.phase === "members" || st.phase === "sprint" ? '<button id="b-end" class="ghost">提前結算</button>' : "") +
        (META.api ? '<input id="pin" type="password" placeholder="老師密碼" value="' + esc(safeGet("bingo:pin") || "") + '" style="font:inherit;padding:10px;border-radius:12px;border:2px solid var(--line);width:120px">' : "") +
        '<button id="b-reset" class="ghost" style="margin-left:auto">重設</button></div>' +
        '<div class="war">' + groups.map(function (g) {
          var G = st.groups[g.id], col = GROUP_COLORS[g.id];
          return '<div class="panel' + (G.score === best && best > 0 ? " lead" : "") + '"><h3><span style="background:' + col + '">第 ' + g.id + ' 組</span><span class="total" style="color:' + col + ';background:none">' + G.score + "</span></h3>" +
            '<div class="onstage">' + onStage(g, G, st) + "</div>" +
            '<div class="board">' + LAYOUT.map(function (it, pos) { return cellHTML(it, pos, G.cells[pos], col, false); }).join("") + "</div>" +
            '<div class="stats"><span>佔領 ' + G.cellsOwned + "</span><span>連線 " + G.lines + "</span><span>組長 " + G.leaderShots + "/" + META.leaderShots + "</span></div></div>";
        }).join("") + "</div></div>";
      var pinEl = document.getElementById("pin");
      if (pinEl) pinEl.onchange = function () { safeSet("bingo:pin", pinEl.value); };
      var bm = document.getElementById("b-mem"), be = document.getElementById("b-end");
      if (bm) bm.onclick = function () { Store.push({ type: "phase", phase: "members", endAt: Date.now() + META.memberMinutes * 60000 }); };
      if (be) be.onclick = function () { Store.push({ type: "phase", phase: "ended", endAt: 0 }).then(function () { location.hash = "#/result"; }); };
      bindClsSwitch();
      document.getElementById("b-reset").onclick = function () {
        openModal('<h2>重設全部紀錄？</h2><p class="q">所有組的格子、分數和作答紀錄都會清空，無法復原。</p><div class="actions"><button class="ghost" id="c">取消</button><button class="warn" id="y">清空</button></div>');
        document.getElementById("c").onclick = closeModal;
        document.getElementById("y").onclick = function () { closeModal(); Store.push({ type: "reset" }); };
      };
    }
  }

  function onStage(g, G, st) {
    if (st.phase === "sprint") { var l = g.members.filter(function (m) { return m.role === "組長"; })[0]; return "上場：組長 " + (l ? l.seat : "") + "　" + G.leaderShots + "/" + META.leaderShots; }
    if (st.phase !== "members") return "&nbsp;";
    if (!G.active) return '<span class="wait">等待選人上場…</span>';
    return "上場：組員 " + G.active + "　" + (G.seatShots[G.active] || 0) + "/" + META.memberShots;
  }

  // ---------- 結算・失守格救援 ----------
  var rowsCache = [];
  function viewResult() {
    rerender = draw; draw();
    function draw() {
      if (document.querySelector(".modal")) return;
      var st = derive(Store.get()), groups = GROUPS();
      var rows = LAYOUT.map(function (it, pos) {
        var tries = [], lost = 0;
        groups.forEach(function (g) {
          var cell = st.groups[g.id].cells[pos];
          tries = tries.concat(cell.tries);
          if (cell.wrong && !cell.own) lost++;
        });
        var wrong = tries.filter(function (t) { return !t.ok; }).length;
        var rights = tries.filter(function (t) { return t.ok; });
        return { pos: pos, it: it, tries: tries.length, wrong: wrong, rights: rights, lost: lost };
      });
      rowsCache = rows;
      var lostRows = rows.filter(function (r) { return r.wrong > 0 && r.rights.length > 0; }).sort(function (a, b) { return b.lost - a.lost || b.wrong - a.wrong; });
      var noneRows = rows.filter(function (r) { return r.tries > 0 && r.rights.length === 0; }).sort(function (a, b) { return b.wrong - a.wrong; });
      var untouched = rows.filter(function (r) { return r.tries === 0; });
      var rank = groups.map(function (g) { return { g: g.id, s: st.groups[g.id] }; }).sort(function (a, b) { return b.s.score - a.s.score || b.s.lines - a.s.lines; });
      app.innerHTML = '<div class="wrap" style="max-width:1400px">' + navBar() +
        '<div class="top"><h1>結算・失守格救援</h1>' + trialBadge() + "</div>" +
        '<div class="res-sec"><h2>名次</h2><div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:8px">' + rank.map(function (x, i) {
          return '<div class="pill" style="font-size:20px;padding:8px 16px;background:' + GROUP_COLORS[x.g] + ';color:#fff">' + (i + 1) + ". 第 " + x.g + " 組　" + x.s.score + " 分（" + x.s.cellsOwned + " 格、" + x.s.lines + " 線）" + (x.s.lines >= 5 ? "　🎁 加送扭蛋" : "") + "</div>";
        }).join("") + "</div></div>" +
        section("失守格救援：請答對的同學分享", "答錯或失守最多的格子排在前面。點題號放大仿題，請答對的同學上台說明怎麼想。", lostRows, true) +
        section("全班沒人答對：教師導學", "有人挑戰、但沒有人答對的格子。", noneRows, false) +
        (untouched.length ? '<div class="res-sec"><h2>沒有人挑戰的格子</h2><p class="muted">' + untouched.map(function (r) { return "第 " + r.it.examNo + " 題"; }).join("、") + "</p></div>" : "") +
        "</div>";
      app.querySelectorAll("[data-show]").forEach(function (el) { el.onclick = function () { showBig(LAYOUT[+el.dataset.show]); }; });
      app.querySelectorAll("[data-wall]").forEach(function (el) {
        el.onclick = function () {
          var no = +el.dataset.wall, right = {};
          rowsCache.forEach(function (r) { if (r.it.examNo === no) r.rights.forEach(function (t) { right[t.seat] = 1; }); });
          openModal('<h2>第 ' + no + ' 題・任務牆</h2><p class="muted">黃框＝遊戲中答對這題的同學</p>' + wallCards(no, true, right) + '<div class="actions"><button id="close">關閉</button></div>');
          bindCards(); document.getElementById("close").onclick = closeAndDraw;
        };
      });
    }
    function section(title, desc, rows, withRights) {
      if (!rows.length) return '<div class="res-sec"><h2>' + title + '</h2><p class="muted">目前沒有。</p></div>';
      return '<div class="res-sec"><h2>' + title + '</h2><p class="muted" style="margin:0 0 6px">' + desc + "</p>" +
        rows.map(function (r) {
          return '<div class="res-row"><span class="no">' + r.it.examNo + '</span><span>' + esc(r.it.unit) + '</span><span class="muted">段考' + rateText(r.it) + "<br>遊戲答錯 " + r.wrong + " 次</span><span>" +
            (withRights ? r.rights.map(function (t) { return '<span class="chip" style="background:' + GROUP_COLORS[t.g] + '">' + t.g + "組 " + t.seat + "號" + (t.role === "組長" ? "（組長）" : "") + "</span>"; }).join("") : "") +
            '</span><span style="display:flex;gap:6px;flex-direction:column"><button data-show="' + r.pos + '">放大題目</button><button class="ghost" data-wall="' + r.it.examNo + '">任務牆（' + wallPosts(r.it.examNo).length + '）</button></span></div>';
        }).join("") + "</div>";
    }
  }
  function showBig(it) {
    var v = 0, revealed = false;
    render();
    function render() {
      var q = it.variants[v];
      openModal('<h2>第 ' + it.examNo + " 題 <span class=\"pill\">" + esc(it.unit) + "</span> " +
        it.variants.map(function (_, i) { return '<button class="' + (i === v ? "" : "ghost") + '" data-v="' + i + '" style="padding:4px 12px;font-size:15px">仿題 ' + (i + 1) + "</button>"; }).join(" ") + "</h2>" +
        questionHTML(q) + '<div class="opts">' + q.opts.map(function (o, i) { return '<div class="opt' + (revealed && i === q.ans ? " right" : "") + '"><span class="k">' + KEYS[i] + "</span>" + esc(o) + "</div>"; }).join("") + "</div>" +
        (revealed ? '<div class="concept">觀念：' + esc(it.concept) + (it.page ? "（講義 " + esc(it.page) + "）" : "") + "</div>" : "") +
        '<div class="actions"><button class="ghost" id="close">關閉</button>' + (revealed ? "" : '<button id="rev">公布答案</button>') + "</div>");
      document.querySelectorAll("[data-v]").forEach(function (b) { b.onclick = function () { v = +b.dataset.v; revealed = false; render(); }; });
      document.getElementById("close").onclick = closeAndDraw;
      var rv = document.getElementById("rev"); if (rv) rv.onclick = function () { revealed = true; render(); };
    }
  }

  // ---------- 各組策略單（列印） ----------
  function viewSheets() {
    rerender = null;
    var cls = CLASS();
    app.innerHTML = '<div class="wrap">' + navBar() + '<div class="top noprint"><h1>各組策略單</h1>' + trialBadge() + '<button onclick="window.print()">列印（每組一張 A4）</button></div>' +
      cls.groups.map(function (g) { return sheet(g, cls); }).join("") + "</div>";
  }
  function sheet(g, cls) {
    var members = g.members.filter(function (m) { return m.role === "組員"; });
    var leader = g.members.filter(function (m) { return m.role === "組長"; })[0];
    var advisor = g.members.filter(function (m) { return m.role === "顧問"; })[0];
    function wrongBy(examNo, list) { return list.filter(function (m) { return (cls.wrong[m.seat] || []).indexOf(examNo) >= 0; }); }
    var grid = "<table class=\"grid\">";
    for (var r = 0; r < 5; r++) {
      grid += "<tr>";
      for (var c = 0; c < 5; c++) {
        var pos = r * 5 + c, it = LAYOUT[pos], w = wrongBy(it.examNo, members);
        grid += '<td class="' + (isHot(pos) ? "hot" : "") + '"><span class="gno">' + it.examNo + "</span> " + (isHot(pos) ? "★" : "") +
          '<div class="tag">' + esc(it.unit) + (it.page ? "・" + esc(it.page) : "") + "</div>" +
          (w.length ? '<div class="who">' + w.map(function (m) { return m.seat; }).join("、") + "</div>" : '<div class="none">組員都答對（留給組長）</div>') + "</td>";
      }
      grid += "</tr>";
    }
    grid += "</table>";
    var tagged = LAYOUT.map(function (it, pos) { return { it: it, pos: pos, w: wrongBy(it.examNo, members) }; });
    var label = function (x) { return x.it.examNo + (isHot(x.pos) ? "★" : ""); };
    var all = tagged.filter(function (x) { return members.length > 1 && x.w.length === members.length; });
    var some = tagged.filter(function (x) { return x.w.length >= 2 && x.w.length < members.length; });
    var none = LAYOUT.filter(function (it) { return wrongBy(it.examNo, members).length === 0; });
    return '<div class="ss"><h2>第 ' + g.id + " 組 策略單｜" + esc(META.title) + "</h2>" +
      '<div class="meta">顧問 ' + (advisor ? advisor.seat : "—") + "　組長 " + (leader ? leader.seat : "—") + "　組員 " + members.map(function (m) { return m.seat; }).join("、") +
      "　｜ 格子裡的座號＝這題段考答錯的組員；★＝熱門格（能連的線最多）</div>" + grid +
      "<h3>顧問優先一起教的題目</h3><p style=\"font-size:13px;margin:0;line-height:1.6\"><b>組員全部都錯：</b>" + (all.length ? all.map(label).join("、") : "沒有") +
      "<br><b>2 人以上錯：</b>" + (some.length ? some.map(label).join("、") : "沒有") + "</p>" +
      "<h3>組員都答對的題目 → 只有組長能打（衝刺用）</h3><p style=\"font-size:13px;margin:0\">" + (none.length ? none.map(function (it) { return "第 " + it.examNo + " 題"; }).join("、") : "沒有") + "</p>" +
      '<h3>比賽怎麼打（顧問、組長在訂正時間轉達給組員）</h3><ul class="tips">' +
      "<li>組員輪老師只計總時間（" + META.memberMinutes + " 分鐘），<b>誰先上、何時換人、每題想多久，由你們自己決定</b>。</li>" +
      "<li>每位組員最多答 <b>" + META.memberShots + " 題</b>，答滿系統會鎖住，一定要換人；換人的時間也算在總時間裡。</li>" +
      "<li><b>先訂正、貼任務牆，才能打。</b>每人用自己的平板開「個人訂正」，和 e度 討論後把【訂正紀錄】貼回任務牆；沒貼過的題目，比賽平板上會鎖住。</li>" +
      "<li>在比賽平板按自己的座號上場後，<b>黃框的格子才是你能選的</b>（你答錯、而且貼過任務牆的題）。戰況頁會顯示誰正在答題，全班一起監督。</li>" +
      "<li>答錯一次，這格還能補救（會換另一題仿題），再錯就封死。<b>沒把握就不要急著答第二次</b>：先換別人上場，自己拿平板去任務牆看其他同學和 e度 討論的結果，弄懂了再回來。</li>" +
      "<li>補救的人必須<b>段考也錯這一題、而且貼過任務牆</b>；如果組上只有一個人錯這題，就是他自己補救，或留給組長在衝刺時打。只有組長能打不是自己錯的題。</li>" +
      "<li>優先打★熱門格和快連成線的格子；組員都答對的題目留給組長衝刺。</li></ul>" +
      '<h3>訂正分配（每位組員至少 ' + META.memberShots + ' 題，貼上任務牆）</h3><table class="assign"><tr><th style="width:16%">組員</th><th>可以打的題號（段考答錯）</th><th style="width:34%">負責訂正</th></tr>' +
      members.map(function (m) {
        var can = LAYOUT.filter(function (it) { return (cls.wrong[m.seat] || []).indexOf(it.examNo) >= 0; }).map(function (it) { return it.examNo; });
        return "<tr><td>" + m.seat + "</td><td>" + (can.length ? can.join("、") : "（沒有板上的錯題）") + "</td><td>____ ____ ____ ____ ____</td></tr>";
      }).join("") + "</table></div>";
  }


  // ---------- 任務牆卡片（共用） ----------
  function wallCards(no, showSeat, hi, mySeat) {
    var L = wallPosts(no), R = reactions(no), VD = verdicts(no), rev = mySeat && isReviewer(mySeat);
    if (!L.length) return '<p class="muted">還沒有人貼這一題。</p>';
    return '<div class="wallg">' + L.map(function (p) {
      var x = R[p.seat] || { agree: 0, ask: 0 }, ask = x.ask >= 2 && x.ask >= x.agree;
      var mine = mySeat && p.seat === mySeat;
      return '<div class="wcard' + (hi && hi[p.seat] ? " hi" : "") + (ask ? " ask" : "") + '" data-big="' + esc(p.fix) + '">' +
        '<div class="wwho">' + (showSeat ? p.seat + " 號" : "＃") + (p.cause ? '<span class="cause">' + esc(p.cause) + "</span>" : "") + "</div>" +
        '<div class="wtxt">' + esc(p.fix) + "</div>" +
        (VD[p.seat] ? '<div class="vd ' + VD[p.seat].v + '">審查官 ' + (VD[p.seat].v === "ok" ? "✓ 觀念正確" : "❓ " + esc(VD[p.seat].note || "需要再釐清")) + "</div>" : "") +
        (rev && !mine ? '<div class="revbar"><button class="mini" data-rv="ok" data-to="' + p.seat + '" data-no="' + no + '">✓ 正確</button><input class="rvnote" placeholder="有問題的話，寫一句提醒" data-to="' + p.seat + '"><button class="mini" data-rv="bad" data-to="' + p.seat + '" data-no="' + no + '">❓ 有問題</button></div>' : "") +
        '<div class="wrc">' + (mySeat && !mine ? '<button class="mini" data-r="agree" data-to="' + p.seat + '" data-no="' + no + '">👍 ' + x.agree + '</button><button class="mini" data-r="ask" data-to="' + p.seat + '" data-no="' + no + '">❓ ' + x.ask + "</button>"
          : "<span>👍 " + x.agree + "</span><span>❓ " + x.ask + "</span>") + "</div></div>";
    }).join("") + "</div>";
  }
  function bindCards(mySeat) {
    document.querySelectorAll("[data-rv]").forEach(function (b) {
      b.onclick = function (e) {
        e.stopPropagation();
        var inp = document.querySelector('.rvnote[data-to="' + b.dataset.to + '"]'), note = inp ? inp.value.trim() : "";
        if (b.dataset.rv === "bad" && !note) { inp.focus(); inp.placeholder = "請先寫一句：哪裡有問題？"; return; }
        Store.push({ type: "react", seat: mySeat, to: b.dataset.to, no: +b.dataset.no, v: b.dataset.rv, note: note });
      };
    });
    document.querySelectorAll("[data-r]").forEach(function (b) {
      b.onclick = function (e) { e.stopPropagation(); Store.push({ type: "react", seat: mySeat, to: b.dataset.to, no: +b.dataset.no, v: b.dataset.r }); };
    });
    if (!mySeat) document.querySelectorAll(".wcard[data-big]").forEach(function (c) {
      c.onclick = function () { var d = document.createElement("div"); d.className = "bigtxt"; d.innerHTML = '<div>' + esc(c.dataset.big) + "</div>"; d.onclick = function () { d.remove(); }; document.body.appendChild(d); };
    });
  }

  // ---------- 個人訂正（學生自己的平板） ----------
  var CAUSES = ["觀念錯", "名詞混淆", "讀題讀圖錯", "粗心", "猜的"];
  function boardNos() { return LAYOUT.map(function (it) { return it.examNo; }); }
  function pickText(seat, no) {
    var p = ((CLASS().pick || {})[seat] || {})[no];
    if (!p) return "我當時選錯了";
    if (p === "－") return "我當時沒有作答";
    if (p.length > 1) return "我當時劃了兩個答案（" + p.split("").join("、") + "）";
    return "我當時選了 (" + p + ")";
  }
  function viewMe(no) {
    var seat = safeGet("bingo:me:" + CLS) || "";
    rerender = function () { if (!document.querySelector(".modal") && !document.activeElement.matches("textarea,input")) draw(); };
    draw();
    function draw() {
      if (!seat) return chooseSeat();
      if (isReviewer(seat)) return reviewerPage();
      var wrong = (CLASS().wrong[seat] || []).filter(function (n) { return boardNos().indexOf(n) >= 0; });
      var others = ((CLASS().wrongAll || {})[seat] || []).filter(function (n) { return boardNos().indexOf(n) < 0; });
      if (no && wrong.indexOf(no) >= 0) return itemPage(no, false);
      if (no && others.indexOf(no) >= 0) return itemPage(no, true);
      var done = wrong.filter(function (n) { return hasPosted(seat, n); }).length;
      app.innerHTML = '<div class="wrap me">' + navBar() + '<div class="top"><h1>' + CLS + " 班 " + seat + ' 號・個人訂正</h1><button class="ghost" id="chg">換座號</button></div>' +
        '<div class="banner">你在賓果盤上有 <b>' + wrong.length + '</b> 題答錯，已貼任務牆 <b>' + done + "</b> 題。<br>點一題 → 複製開頭給 e度 → 和 e度 討論 → 把 e度 整理的【訂正紀錄】貼回來。<b>貼過任務牆的題目，比賽時才能作答。</b></div>" +
        '<div class="melist">' + wrong.map(function (n) {
          var it = LAYOUT.filter(function (x) { return x.examNo === n; })[0], ok = hasPosted(seat, n);
          return '<a class="mi' + (ok ? " ok" : "") + '" href="#/me/' + n + '"><span class="no">' + n + "</span><span>" + esc(it.unit) + "</span><b>" + (ok ? "✓ 已貼" : "未訂正") + "</b><small>任務牆 " + wallPosts(n).length + " 則</small></a>";
        }).join("") + "</div>" + (wrong.length ? "" : '<p class="muted">賓果盤上沒有你答錯的題目，可以去幫組員，或到任務牆看看大家的訂正。</p>') +
        (others.length ? '<h2 style="margin-top:22px">其他錯題（不在賓果盤，回家可以繼續和 e度 訂正）</h2><div class="melist">' + others.map(function (n) {
          var o = B.others[n] || {};
          return '<a class="mi" href="#/me/' + n + '"><span class="no">' + n + "</span><span>" + esc(o.unit || "") + "</span><small>不在賓果盤</small></a>";
        }).join("") + "</div>" : "") + "</div>";
      document.getElementById("chg").onclick = function () { seat = ""; safeSet("bingo:me:" + CLS, ""); draw(); };
    }
    function reviewerPage() {
      if (no) return reviewItem(no);
      var items = LAYOUT.map(function (it) {
        var posts = wallPosts(it.examNo), vd = verdicts(it.examNo), done = posts.filter(function (p) { return vd[p.seat]; }).length;
        return { it: it, n: posts.length, todo: posts.length - done };
      }).sort(function (a, b) { return b.todo - a.todo || b.n - a.n || a.it.examNo - b.it.examNo; });
      app.innerHTML = '<div class="wrap me">' + navBar() + '<div class="top"><h1>' + CLS + " 班 " + seat + ' 號・任務牆審查官</h1><button class="ghost" id="chg">換座號</button></div>' +
        '<div class="banner">你的任務：看各題任務牆上同學貼的訂正。<b>觀念正確</b>按「✓ 正確」；<b>有錯或講不清楚</b>寫一句提醒再按「❓ 有問題」。你標 ❓ 的題目，會出現在老師的「待導學」清單。待審多的題目排在前面。</div>' +
        '<div class="melist">' + items.map(function (x) {
          return '<a class="mi' + (x.n && !x.todo ? " ok" : "") + '" href="#/me/' + x.it.examNo + '"><span class="no">' + x.it.examNo + "</span><span>" + esc(x.it.unit) + "</span><b>" + (x.todo ? "待審 " + x.todo + " 則" : x.n ? "✓ 審完" : "還沒有貼文") + "</b><small>任務牆 " + x.n + " 則</small></a>";
        }).join("") + "</div></div>";
      document.getElementById("chg").onclick = function () { seat = ""; safeSet("bingo:me:" + CLS, ""); draw(); };
    }
    function reviewItem(n) {
      var it = LAYOUT.filter(function (x) { return x.examNo === n; })[0];
      app.innerHTML = '<div class="wrap me">' + navBar() + '<div class="top"><a class="ghostlink" href="#/me">← 全部題目</a><h1>審查第 ' + n + ' 題 <span class="pill">' + esc(it.unit) + "</span></h1></div>" +
        '<div class="banner">正解與觀念：' + esc(it.concept) + "</div>" + '<div id="wl">' + wallCards(n, true, null, seat) + "</div></div>";
      bindCards(seat);
      rerender = function () { var w = document.getElementById("wl"); if (w && !document.activeElement.matches("input")) { w.innerHTML = wallCards(n, true, null, seat); bindCards(seat); } };
    }
    function chooseSeat() {
      var seats = Object.keys(CLASS().wrong).sort();
      app.innerHTML = '<div class="wrap">' + navBar() + '<div class="top"><h1>' + CLS + ' 班・請選你的座號</h1></div><div class="seats">' +
        seats.map(function (x) { return '<button class="ghost" data-s="' + x + '">' + (+x) + "</button>"; }).join("") + "</div></div>";
      app.querySelectorAll("[data-s]").forEach(function (b) { b.onclick = function () { seat = b.dataset.s; safeSet("bingo:me:" + CLS, seat); draw(); }; });
    }
    function itemPage(n, off) {
      var it = off ? B.others[n] : LAYOUT.filter(function (x) { return x.examNo === n; })[0];
      var mine = wallPosts(n).filter(function (p) { return p.seat === seat; })[0];
      var opener = "我要訂正自然科第二次段考第 " + n + " 題" + (off ? "（這題不在賓果盤上）" : "") + "。\n題目：" + (it.stem || "") + "\n選項：" + (it.opts || "") + (it.fig ? "\n圖的說明：" + it.fig : "") + "\n" + pickText(seat, n) + "。";
      app.innerHTML = '<div class="wrap me">' + navBar() + '<div class="top"><a class="ghostlink" href="#/me">← 我的錯題</a><h1>第 ' + n + " 題 <span class=\"pill\">" + esc(it.unit) + "</span></h1>" + (mine ? '<span class="pill okp">✓ 已貼任務牆</span>' : "") + "</div>" +
        '<div class="step3"><div class="st"><b>① 複製開頭，貼到 e度</b><div class="copyline">' + esc(opener).replace(/\n/g, "<br>") + '</div><button id="cp">複製</button><span class="muted" id="cpm"></span></div>' +
        '<div class="st"><b>② 和 e度 討論</b><p class="muted" style="margin:4px 0">說出你當時為什麼這樣選，回答 e度 的提問。e度 最後會整理一段【訂正紀錄】。</p></div>' +
        '<div class="st"><b>③ 把【訂正紀錄】整段貼在這裡</b><textarea id="paste" placeholder="長按 → 貼上 e度 的【訂正紀錄】">' + "</textarea>" +
        '<div class="cz">錯因：' + CAUSES.map(function (c) { return '<button class="ghost cb" data-c="' + c + '">' + c + "</button>"; }).join("") + "</div>" +
        '<label class="muted">我的訂正（會貼到任務牆）</label><textarea id="fix" style="min-height:90px">' + esc(mine ? mine.fix : "") + "</textarea>" +
        '<div class="actions" style="justify-content:flex-start"><button id="send">' + (mine ? "更新任務牆" : "貼到任務牆") + '</button><span id="sm" class="muted"></span></div></div></div>' +
        '<h2 style="margin-top:22px">任務牆：大家怎麼訂正第 ' + n + " 題</h2>" + '<div id="wl">' + wallCards(n, false, null, seat) + "</div></div>";
      if (off) {
        var sts = app.querySelectorAll(".step3 .st"); if (sts[2]) sts[2].remove();
        var h2 = app.querySelector(".me > h2"), wl = document.getElementById("wl"); if (h2) h2.remove(); if (wl) wl.remove();
        app.querySelector(".step3").insertAdjacentHTML("beforeend", '<div class="banner">這一題不在今天的賓果盤上，不用貼任務牆。可以現在和 e度 訂正；今天沒做完，也歡迎回家後繼續用 e度 訂正。</div>');
        document.getElementById("cp").onclick = function () {
          var done = function () { document.getElementById("cpm").textContent = "已複製，去 e度 貼上"; };
          if (navigator.clipboard) navigator.clipboard.writeText(opener).then(done, function () { fallbackCopy(opener); done(); }); else { fallbackCopy(opener); done(); }
        };
        rerender = null; return;
      }
      var cause = mine ? mine.cause : "";
      function paintCause() { app.querySelectorAll(".cb").forEach(function (b) { b.className = (b.dataset.c === cause ? "" : "ghost ") + "cb"; }); }
      paintCause();
      app.querySelectorAll(".cb").forEach(function (b) { b.onclick = function () { cause = b.dataset.c; paintCause(); }; });
      document.getElementById("cp").onclick = function () {
        var done = function () { document.getElementById("cpm").textContent = "已複製，去 e度 貼上"; };
        if (navigator.clipboard) navigator.clipboard.writeText(opener).then(done, function () { fallbackCopy(opener); done(); }); else { fallbackCopy(opener); done(); }
      };
      document.getElementById("paste").oninput = function (e) {
        var t = e.target.value, mc = t.match(/錯因[:：]\s*([^\n]+)/), mf = t.match(/我的訂正[:：]\s*([\s\S]+?)(\n\s*(講義|題號|我選|正解|錯因|學生原話)[:：]|$)/);
        if (mc) { var c0 = CAUSES.filter(function (c) { return mc[1].indexOf(c) >= 0; })[0]; if (c0) { cause = c0; paintCause(); } }
        document.getElementById("fix").value = (mf ? mf[1] : t).trim();
      };
      document.getElementById("send").onclick = function () {
        var fix = document.getElementById("fix").value.trim(), sm = document.getElementById("sm");
        if (!fix) { sm.textContent = "先貼上 e度 的【訂正紀錄】"; return; }
        if (!cause) { sm.textContent = "請選一個錯因"; return; }
        sm.textContent = "送出中…";
        Store.push({ type: "fix", seat: seat, no: n, cause: cause, fix: fix }).then(function (r) { sm.textContent = r.ok ? "✓ 已貼到任務牆，比賽時可以打這一題" : r.error; });
      };
      bindCards(seat);
      rerender = function () { var w = document.getElementById("wl"); if (w) { w.innerHTML = wallCards(n, false, null, seat); bindCards(seat); } };
    }
  }
  function fallbackCopy(t) { var a = document.createElement("textarea"); a.value = t; document.body.appendChild(a); a.select(); try { document.execCommand("copy"); } catch (e) {} a.remove(); }

  // ---------- 任務牆・待導學（教師投影） ----------
  var wallSeat = false;
  function viewWall(no) {
    rerender = draw; draw();
    function draw() {
      if (document.querySelector(".bigtxt")) return;
      var st = derive(Store.get()), groups = GROUPS();
      var info = LAYOUT.map(function (it, pos) {
        var tries = [], wrongN = 0, right = 0;
        groups.forEach(function (g) { var c = st.groups[g.id].cells[pos]; tries = tries.concat(c.tries); });
        tries.forEach(function (t) { if (t.ok) right++; else wrongN++; });
        var R = reactions(it.examNo), ask = 0; Object.keys(R).forEach(function (k) { ask += R[k].ask; });
        var VD = verdicts(it.examNo), bad = Object.keys(VD).filter(function (k) { return VD[k].v === "bad"; }).length;
        return { it: it, pos: pos, posts: wallPosts(it.examNo).length, wrong: wrongN, right: right, ask: ask, bad: bad };
      });
      var need = info.filter(function (x) { return x.wrong >= 2 || (x.wrong > 0 && x.right === 0) || x.bad > 0; }).sort(function (a, b) { return (a.right ? 1 : 0) - (b.right ? 1 : 0) || b.wrong - a.wrong; });
      var cur = no ? info.filter(function (x) { return x.it.examNo === no; })[0] : null;
      app.innerHTML = '<div class="wrap" style="max-width:1500px">' + navBar() + '<div class="top"><h1>任務牆' + (cur ? "・第 " + no + " 題" : "・待導學") + '</h1><span class="pill">' + phaseName(st.phase) + '</span><span class="timer" data-timer>' + (st.endAt ? fmt(timeLeft(st)) : "--:--") + '</span><button class="ghost" id="seatT" style="margin-left:auto">' + (wallSeat ? "隱藏座號" : "顯示座號") + "</button></div>" +
        (cur ? '<p><a href="#/wall">← 回到全部題目</a>　遊戲答錯 ' + cur.wrong + " 次・答對 " + cur.right + " 次・❓ " + cur.ask + "</p>" + wallCards(no, wallSeat) :
        '<div class="res-sec"><h2>需要導學（答錯 2 次以上、有人挑戰但沒人答對、或審查官標 ❓）</h2>' + (need.length ? '<div class="needs">' + need.map(chip).join("") + "</div>" : '<p class="muted">目前沒有。</p>') + "</div>" +
        '<div class="res-sec"><h2>全部題目（點題號看貼文）</h2><div class="needs">' + info.slice().sort(function (a, b) { return a.it.examNo - b.it.examNo; }).map(chip).join("") + "</div></div>") + "</div>";
      document.getElementById("seatT").onclick = function () { wallSeat = !wallSeat; draw(); };
      bindCards();
      function chip(x) {
        return '<a class="nchip' + (x.right === 0 && x.wrong > 0 ? " none" : "") + '" href="#/wall/' + x.it.examNo + '"><span class="no">' + x.it.examNo + "</span><span>" + esc(x.it.unit) + "</span><small>貼文 " + x.posts + "・❓" + x.ask + (x.bad ? "・審查❓" + x.bad : "") + "<br>答錯 " + x.wrong + "・答對 " + x.right + "</small></a>";
      }
    }
  }

  // ---------- 分組設定 ----------
  function viewSetup() {
    rerender = null;
    var G = GROUPS(), seats = Object.keys(CLASS().wrong);
    function seatsOf(g, role) { return g.members.filter(function (m) { return m.role === role; }).map(function (m) { return +m.seat; }).join(" "); }
    app.innerHTML = '<div class="wrap">' + navBar() + '<div class="top"><h1>' + CLS + ' 班・分組設定</h1>' + clsSwitch() + '</div>' +
      '<p class="muted">輸入座號，多個座號用空白隔開。按「儲存」後，各組平板、戰況頁、策略單都會改用這份分組。本班座號：' + seats.map(function (x) { return +x; }).join(" ") + "</p>" +
      '<table class="setup"><tr><th>組別</th><th>顧問</th><th>組長</th><th>組員</th></tr>' + [1, 2, 3, 4, 5].map(function (i) {
        var g = G.filter(function (x) { return x.id === i; })[0] || { members: [] };
        return "<tr><td>第 " + i + ' 組</td><td><input data-g="' + i + '" data-r="顧問" value="' + seatsOf(g, "顧問") + '"></td><td><input data-g="' + i + '" data-r="組長" value="' + seatsOf(g, "組長") + '"></td><td><input data-g="' + i + '" data-r="組員" value="' + seatsOf(g, "組員") + '"></td></tr>';
      }).join("") + '<tr><td>審查官</td><td colspan="3"><input id="revs" value="' + REVIEWERS().map(function (x) { return +x; }).join(" ") + '" placeholder="沒分到組的顧問座號"></td></tr></table><div class="actions" style="justify-content:flex-start"><button id="save">儲存分組</button><span id="sv" class="muted"></span></div></div>';
    bindClsSwitch();
    document.getElementById("save").onclick = function () {
      var out = [1, 2, 3, 4, 5].map(function (i) { return { id: i, members: [] }; }), used = {}, err = "";
      app.querySelectorAll("input[data-g]").forEach(function (inp) {
        inp.value.split(/[\s,，、]+/).filter(Boolean).forEach(function (x) {
          var s2 = String(+x).padStart(2, "0");
          if (seats.indexOf(s2) < 0) err = err || ("座號 " + x + " 不在本班名單");
          if (used[s2]) err = err || ("座號 " + x + " 重複了");
          used[s2] = 1; out[+inp.dataset.g - 1].members.push({ seat: s2, role: inp.dataset.r });
        });
      });
      var revs = [];
      document.getElementById("revs").value.split(/[\s,，、]+/).filter(Boolean).forEach(function (x) {
        var s2 = String(+x).padStart(2, "0");
        if (seats.indexOf(s2) < 0) err = err || ("座號 " + x + " 不在本班名單");
        if (used[s2]) err = err || ("座號 " + x + " 重複了");
        used[s2] = 1; revs.push(s2);
      });
      var sv = document.getElementById("sv");
      if (err) { sv.textContent = err; return; }
      sv.textContent = "儲存中…";
      Store.push({ type: "groups", groups: out, reviewers: revs }).then(function (r) { sv.textContent = r.ok ? "✓ 已儲存（各台平板幾秒內會更新）" : r.error; });
    };
  }

  // ---------- 小工具 ----------
  function openModal(html) { closeModal(); var m = document.createElement("div"); m.className = "modal"; m.innerHTML = '<div class="sheet">' + html + "</div>"; document.body.appendChild(m); }
  function closeModal() { var m = document.querySelector(".modal"); if (m) m.remove(); }
  function closeAndDraw() { closeModal(); if (rerender) rerender(); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function storageOK() { try { localStorage.setItem("__t", "1"); localStorage.removeItem("__t"); return true; } catch (e) { return false; } }
  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  route();
})();
