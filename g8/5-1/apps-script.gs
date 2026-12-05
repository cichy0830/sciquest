/**
 * 5-1 溫度計偵探站：收學生的結論、投票，給教師投影頁讀取
 *
 * 部署步驟（只要做一次）：
 * 1. 在 biomin@hlc.edu.tw 的雲端硬碟新增一個 Google 試算表，命名「5-1 溫度計偵探站」。
 * 2. 試算表上方選單：擴充功能 → Apps Script，把這整份程式貼上，存檔。
 * 3. 右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」：
 *    執行身分：我；誰可以存取：所有人。按「部署」，第一次需要授權。
 * 4. 複製「網頁應用程式網址」（…/exec 結尾），貼到 index.html 與 teacher.html 裡 CONFIG.SHEET_URL 的引號中。
 */
const SHEET_NAME = "紀錄";

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(["時間", "代號", "座號", "身分", "類型", "內容", "其他"]);
  }
  return sh;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* 學生頁送出：c1 任務一結論、c2 任務二結論、q1／q2 迷思題、final 一句話 */
function doPost(e) {
  const d = JSON.parse(e.postData.contents || "{}");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_().appendRow([new Date(), d.run || "", String(d.seat || ""), d.role || "", d.kind || "", d.text || "", JSON.stringify(d.extra || {})]);
  } finally {
    lock.releaseLock();
  }
  return json_({ ok: true });
}

/* 教師頁讀取：?run=802-1207 */
function doGet(e) {
  const run = (e.parameter && e.parameter.run) || "";
  const values = sheet_().getDataRange().getValues().slice(1);
  const rows = values
    .filter(r => !run || String(r[1]) === run)
    .map(r => ({ t: r[0], run: r[1], seat: String(r[2]), role: r[3], kind: r[4], text: r[5] }));
  return json_({ rows });
}
