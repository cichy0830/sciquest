# 爬山淹水（第三版）部署說明

這個資料夾就是 Apps Script 專案的全部檔案：

| 檔案 | 內容 |
|---|---|
| `Code.gs` | 後端＋遊戲規則（取代原本的「程式碼.gs」） |
| `index.html` | 學生／老師／戰況頁 |
| `unit.html` | **原本的 5-1～5-2 題庫（21 題，一字未改）** |
| `unit_5_3.html` | 新的 5-3 比熱題庫（24 題） |
| `appsscript.json` | 專案設定（沿用原本的） |
| `試玩版.html` | 不用部署，直接用瀏覽器打開就能試玩（有機器人），clasp 不會上傳它 |

## 這一版新增
1. **可選題庫**：老師控制台「開始前設定」→「這一次玩的題庫」選 5-1～5-2 或 5-3 → 套用。換題庫會清空學生進度，只能在按「開始」之前換。兩個題庫都保留，不會互相覆蓋。
2. **錯題排行**：老師控制台下方隨時看得到；結束時戰況頁的結算畫面會列出前 8 名（導學用）。
   - 計算題換數字也算同一題（同一個題目編號）。
   - 概念相似的題目合併成一類：在題庫裡寫 `grp:'類別代號'`，類別名稱寫在題庫的 `groups`。5-3 已分好 5 類；5-1～5-2 保持原樣，以單題排名。
3. 規則改成第二版（試玩版）：山高 20 格、15 分鐘、前 1.5 分鐘不漲水、天使／惡魔。舊資料會自動換成新版。
4. 答題紀錄多一欄「題庫」。

## 部署方法 A：用 clasp（Mac mini 自動）
```bash
cd climb-gas
npm install -g @google/clasp   # 第一次才需要
clasp login                    # 第一次才需要，用 biomin@hlc.edu.tw 登入
clasp push -f                  # 上傳；會把雲端的「程式碼.gs」換成 Code.gs
clasp deploy -i AKfycbx7c_fpkCUUw8uA5r7KMQaZ3MC2bLHzSmqHle55BzGA4RPOI17fVlaaZ_Grsc3N0OMT -d "v3 可選題庫＋錯題排行"
```
最後一行是更新**原本的部署**，學生用的網址不變。
（第一次使用 clasp 要先到 https://script.google.com/home/usersettings 開啟「Google Apps Script API」。）

## 部署方法 B：手動貼上
1. 打開 Apps Script 專案。
2. 「程式碼.gs」全部內容換成 `Code.gs`。
3. `index.html`、`unit.html` 全部內容換成這裡的版本（unit.html 其實沒變，可略過）。
4. 新增 HTML 檔，命名 `unit_5_3`，貼上 `unit_5_3.html`。
5. 部署 → 管理部署作業 → 編輯（鉛筆）→ 版本選「新版本」→ 部署。網址不變。

## 以後加新單元
新增 `unit_X_X.html`（格式同 unit_5_3），再把檔名加進 `Code.gs` 的 `UNIT_FILES`。
