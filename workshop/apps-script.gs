/* ===== B5-2 研習專用後台：透鏡探究站（4-4） =====
 * 和學生用的 SciQuest 後台完全分開。請在「新的 Google 試算表 → 擴充功能 → Apps Script」整份貼上，
 * 再部署成網頁應用程式（執行身分：我；存取權：所有人）。
 * 小組實驗數據（ev=d 上傳、action=data 讀全班）、即時進度（ev=p）、導學閘門 A/B/C（action=gate／open，不需密碼）、成果牆（ev=w、ev=r、action=wall）。
 * 「清除進度」密碼：0830（會清除進度、成果牆與關卡狀態）。
 */
const UNITS = {
  '4-4': { tag: '', secs: ['名詞','整理規律','特殊光線','成果牆','回到開場'] }
};
let REC, AVG, PROG, SECS, TAG;
function unit_(p) {
  const u = UNITS['4-4'];
  TAG = u.tag; REC = '紀錄'; AVG = '各組平均'; PROG = '進度'; SECS = u.secs;
}
const RESET_PIN = '0830';

function doGet(e) {
  const p = (e && e.parameter) || {};
  let out;
  try {
    unit_(p);
    if (p.action === 'board') out = board_();
    else if (p.action === 'gate') out = gate_(p);
    else if (p.action === 'open') out = open_(p);
    else if (p.action === 'reset') out = reset_(p);
    else if (p.action === 'wall') out = wall_();
    else if (p.ev === 'w') out = wallPost_(p);
    else if (p.ev === 'r') out = react_(p);
    else if (p.ev === 'd') out = dataPost_(p);
    else if (p.action === 'data') out = data_();
    else if (p.ev === 'p') out = progress_(p);
    else out = record_(p);
  } catch (err) { out = { ok: false, err: String(err) }; }
  const txt = JSON.stringify(out);
  if (p.callback) return ContentService.createTextOutput(p.callback + '(' + txt + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  return ContentService.createTextOutput(txt).setMimeType(ContentService.MimeType.JSON);
}

function sheet_(name, header) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (header && sh.getLastRow() === 0) sh.appendRow(header);
  return sh;
}

/* 完成時的成績（與原本相同的欄位） */
function record_(p) {
  if (!p.s) return { ok: false, err: 'no seat' };
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = sheet_(REC, ['送出時間','完成時間','組別','座號','分數','第一次答對','題數'].concat(SECS, ['紀錄編號']));
    const n = sh.getLastRow();
    if (p.id && n > 1) {
      const ids = sh.getRange(2, 8 + SECS.length, n - 1, 1).getValues().map(r => String(r[0]));
      if (ids.indexOf(String(p.id)) >= 0) return { ok: true, dup: true };
    }
    const row = [new Date(), p.t || '', p.g || '', p.s, Number(p.sc) || 0, Number(p.ok) || 0, Number(p.n) || 0];
    for (let i = 0; i < SECS.length; i++) row.push("'" + (p['r' + i] || ''));
    row.push(p.id || '');
    sh.appendRow(row);
    markDone_(p);
    averages_();
    return { ok: true };
  } finally { lock.releaseLock(); }
}

/* 即時進度：每個座號一列，有新資料就覆蓋 */
const PH = ['座號','組別','目前步驟','總步驟','步驟名稱','第一次答對','已作答','完成','分數','更新時間','紀錄編號'];
function progress_(p) {
  if (!p.s) return { ok: false };
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = sheet_(PROG, PH);
    const row = [String(p.s), p.g || '', Number(p.i) || 0, Number(p.n) || 0, p.k || '', Number(p.ok) || 0, Number(p.ans) || 0, p.done === '1' ? '是' : '', p.sc || '', new Date(), p.id || ''];
    const r = findSeat_(sh, p.s);
    if (r) {
      // 已完成的學生不要被舊的進度蓋回去
      const old = sh.getRange(r, 1, 1, PH.length).getValues()[0];
      if (old[7] === '是' && p.done !== '1' && String(old[10]) === String(p.id)) return { ok: true, kept: true };
      sh.getRange(r, 1, 1, PH.length).setValues([row]);
    } else sh.appendRow(row);
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function markDone_(p) {
  const sh = sheet_(PROG, PH);
  const row = [String(p.s), p.g || '', 0, 0, '完成', Number(p.ok) || 0, Number(p.n) || 0, '是', Number(p.sc) || 0, new Date(), p.id || ''];
  const r = findSeat_(sh, p.s);
  if (r) {
    const old = sh.getRange(r, 1, 1, PH.length).getValues()[0];
    row[2] = old[3] || old[2]; row[3] = old[3];
    sh.getRange(r, 1, 1, PH.length).setValues([row]);
  } else sh.appendRow(row);
}
function findSeat_(sh, seat) {
  const n = sh.getLastRow(); if (n < 2) return 0;
  const v = sh.getRange(2, 1, n - 1, 1).getValues();
  for (let i = 0; i < v.length; i++) if (String(v[i][0]) === String(seat)) return i + 2;
  return 0;
}

/* 教師頁讀取 */
function board_() {
  const sh = sheet_(PROG, PH);
  const n = sh.getLastRow();
  const rows = n < 2 ? [] : sh.getRange(2, 1, n - 1, PH.length).getValues();
  return { ok: true, now: new Date().toISOString(), rows: rows.map(r => ({
    s: String(r[0]), g: String(r[1]), i: r[2], n: r[3], k: r[4], ok: r[5], ans: r[6], done: r[7] === '是', sc: r[8],
    t: r[9] instanceof Date ? r[9].toISOString() : String(r[9]) })) };
}

/* 導學閘門：老師在教師頁按「開放」，當天有效；學生頁每 3 秒問一次 */
function today_() { return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd'); }
function gate_(p) {
  const v = PropertiesService.getScriptProperties().getProperty('gate' + TAG + ((p && p.n) || ''));
  return { ok: true, open: v === today_() };
}
function open_(p) {
  const pr = PropertiesService.getScriptProperties(), key = 'gate' + TAG + (p.n || '');
  if (p.v === '1') pr.setProperty(key, today_()); else pr.deleteProperty(key);
  return { ok: true, open: p.v === '1' };
}

/* 教師頁「清除進度」：只清進度表，成績紀錄保留 */
function reset_(p) {
  if (p.pin !== RESET_PIN) return { ok: false, err: 'pin' };
  const sh = sheet_(PROG, PH);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, PH.length).clearContent();
  const pr = PropertiesService.getScriptProperties();
  ['', 'A', 'B', 'C'].forEach(n => pr.deleteProperty('gate' + TAG + n));
  [WALL_(), REACT_(), '實驗數據'].forEach(name => { const w = SpreadsheetApp.getActive().getSheetByName(name); if (w && w.getLastRow() > 1) w.getRange(2, 1, w.getLastRow() - 1, w.getLastColumn()).clearContent(); });
  return { ok: true };
}

/* 各組平均（每次有成績就重算） */
function averages_() {
  const sh = sheet_(REC); const n = sh.getLastRow(); if (n < 2) return;
  const v = sh.getRange(2, 1, n - 1, 8 + SECS.length).getValues();
  const G = {}, all = { c: 0, sum: 0, max: -1, min: 101, sec: SECS.map(() => [0, 0]) };
  v.forEach(r => {
    const g = String(r[2]); const sc = Number(r[4]) || 0;
    G[g] = G[g] || { c: 0, sum: 0, max: -1, min: 101, sec: SECS.map(() => [0, 0]) };
    [G[g], all].forEach(o => {
      o.c++; o.sum += sc; o.max = Math.max(o.max, sc); o.min = Math.min(o.min, sc);
      SECS.forEach((_, i) => { const m = String(r[7 + i]).replace("'", '').split('/'); o.sec[i][0] += Number(m[0]) || 0; o.sec[i][1] += Number(m[1]) || 0; });
    });
  });
  const line = (name, o) => [name, o.c, Math.round(o.sum / o.c), o.max, o.min].concat(o.sec.map(x => x[1] ? Math.round(100 * x[0] / x[1]) + '%' : '-'));
  const out = [['組別','人數','平均分數','最高分','最低分'].concat(SECS.map(s => s + '答對率'))];
  Object.keys(G).sort((a, b) => (Number(a) || 99) - (Number(b) || 99)).forEach(g => out.push(line(/^\d+$/.test(g) ? '第 ' + g + ' 組' : g, G[g])));
  out.push(line('全部', all));
  const a = sheet_(AVG); a.clearContents(); a.getRange(1, 1, out.length, out[0].length).setValues(out);
}

/* ===== 成果牆（4-4）：每個座號一張卡片，重貼就覆蓋 ===== */
function WALL_() { return '成果牆' + TAG; }
function REACT_() { return '成果牆回應' + TAG; }
function wallPost_(p) {
  if (!p.s || !p.x) return { ok: false };
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = sheet_(WALL_(), ['座號','組別','內容','更新時間','紀錄編號']);
    const row = [String(p.s), p.g || '', String(p.x).slice(0, 1500), new Date(), p.id || ''];
    const r = findSeat_(sh, p.s);
    if (r) sh.getRange(r, 1, 1, 5).setValues([row]); else sh.appendRow(row);
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function react_(p) {
  if (!p.s || !p.to) return { ok: false };
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = sheet_(REACT_(), ['從','給','回應','時間']);
    const n = sh.getLastRow(), v = p.v === 'ask' ? 'ask' : 'agree';
    if (n > 1) {
      const d = sh.getRange(2, 1, n - 1, 2).getValues();
      for (let i = 0; i < d.length; i++) if (String(d[i][0]) === String(p.s) && String(d[i][1]) === String(p.to)) {
        sh.getRange(i + 2, 3, 1, 2).setValues([[v, new Date()]]); return { ok: true }; }
    }
    sh.appendRow([String(p.s), String(p.to), v, new Date()]);
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function wall_() {
  const sh = sheet_(WALL_(), ['座號','組別','內容','更新時間','紀錄編號']);
  const n = sh.getLastRow();
  const rows = n < 2 ? [] : sh.getRange(2, 1, n - 1, 4).getValues();
  const cnt = {};
  const rs = sheet_(REACT_(), ['從','給','回應','時間']), m = rs.getLastRow();
  if (m > 1) rs.getRange(2, 1, m - 1, 3).getValues().forEach(r => {
    const k = String(r[1]); cnt[k] = cnt[k] || { agree: 0, ask: 0 }; cnt[k][r[2] === 'ask' ? 'ask' : 'agree']++; });
  const today = today_();
  return { ok: true, rows: rows.filter(r => r[0] && r[3] instanceof Date && Utilities.formatDate(r[3], 'Asia/Taipei', 'yyyy-MM-dd') === today)
    .map(r => ({ s: String(r[0]), g: String(r[1]), x: String(r[2]), t: r[3].toISOString(),
      agree: (cnt[String(r[0])] || {}).agree || 0, ask: (cnt[String(r[0])] || {}).ask || 0 })) };
}

/* ===== 小組實驗數據：每組一列，重傳就覆蓋 ===== */
function dataPost_(p) {
  if (!p.g || !p.d) return { ok: false };
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = sheet_('實驗數據', ['組別','焦距','數據','更新時間']);
    const row = [String(p.g), p.f || '', String(p.d).slice(0, 2000), new Date()];
    const r = findSeat_(sh, p.g);
    if (r) sh.getRange(r, 1, 1, 4).setValues([row]); else sh.appendRow(row);
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function data_() {
  const sh = sheet_('實驗數據', ['組別','焦距','數據','更新時間']);
  const n = sh.getLastRow(), today = today_();
  const rows = n < 2 ? [] : sh.getRange(2, 1, n - 1, 4).getValues();
  return { ok: true, rows: rows.filter(r => r[0] && r[3] instanceof Date && Utilities.formatDate(r[3], 'Asia/Taipei', 'yyyy-MM-dd') === today)
    .map(r => ({ g: String(r[0]), f: String(r[1]), d: String(r[2]) })) };
}
