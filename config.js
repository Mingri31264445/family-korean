// 這兩個值可以公開，真正的保護在資料庫的白名單和 RLS。
// 絕對不要把 sb_secret_ 開頭的金鑰或資料庫密碼放進來。
window.SUPABASE_URL = 'https://YOUR-PROJECT.supabase.co';
window.SUPABASE_KEY = 'sb_publishable_YOUR_KEY';
