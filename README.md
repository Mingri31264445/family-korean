# 家庭韓語教室（雲端版）

給家人用的韓語學習 PWA：字母、拼字、單字複習、考試、獎盃賽和家人排行榜。
純靜態網頁（HTML + JavaScript），登入和資料放在 Supabase。

## 檔案

| 檔案 | 用途 |
|---|---|
| `index.html` | 遊戲本體 |
| `cloud.js` | Google 登入、白名單檢查、進度同步與合併 |
| `config.js` | Supabase 網址和 publishable key |
| `sw.js`、`manifest.webmanifest`、`icons/` | 安裝到手機桌面、離線開啟 |
| `supabase/schema.sql` | 資料表、RLS 權限 |
| `vendor/supabase.js` | supabase-js 2.121.0 |

## 設定步驟

網站網址以 `https://mingri31264445.github.io/family-korean/` 為例。

### 1. 資料庫
1. Supabase → **SQL Editor** → 貼上 `supabase/schema.sql` 全部內容 → **Run**
2. 加入家人（每人執行一次，換掉信箱和稱呼）：

```sql
insert into public.members (email, note)
values (lower('someone@gmail.com'), '我') on conflict do nothing;
```

### 2. 填入 config.js
Supabase → **Settings → API Keys**，把專案網址和 `sb_publishable_` 開頭的 key 填進 `config.js`。
這兩個值可以公開。**`sb_secret_` 開頭的 key 和資料庫密碼絕對不能放進來。**

### 3. 開啟網站
GitHub 儲存庫 → **Settings → Pages** → Source 選 **Deploy from a branch** → `main` / `(root)` → **Save**。
（免費帳號要用公開的儲存庫。）

### 4. Google 登入
1. [Google Cloud Console](https://console.cloud.google.com/) 建立專案，打開 **Google Auth Platform**
2. **Branding** 填名稱和信箱；**Audience** 選 External；如果是測試狀態，要把家人的 Gmail 加進 Test users
3. **Data Access** 確認有 `openid`、`userinfo.email`、`userinfo.profile`
4. **Clients** → Create client → **Web application**
   - Authorized JavaScript origins：`https://mingri31264445.github.io`
   - Authorized redirect URIs：從 Supabase 的 Google 設定頁複製，格式是 `https://<專案代號>.supabase.co/auth/v1/callback`
5. Supabase → **Authentication → Providers → Google**：開啟，貼上 Client ID 和 Client Secret
6. Supabase → **Authentication → URL Configuration**：Site URL 和 Redirect URLs 都填網站網址（結尾的 `/` 要有）
7. 建議同時關閉 Email 登入，只留 Google

### 5. 裝到手機
iPhone 用 Safari 開網站 → 分享 → **加入主畫面**，再從桌面圖示打開並登入。

## 安全設計

- 真正的保護在資料庫：沒登入、不在白名單、或不是用 Google 登入的人，都讀不到任何資料
- 每個人只能改自己的進度，白名單只能在 Supabase 後台修改
- 獎盃是在手機上計算的，家人自己玩沒問題，但不能防止懂技術的人改自己的分數
