-- 家庭韓語教室：資料表與權限
-- 用法：Supabase → SQL Editor → 貼上全部 → Run（重複執行也沒關係）

-- 1. 家人白名單：只有名單上的 Google 帳號讀得到資料
create table if not exists public.members (
  email text primary key check (email = lower(email)),
  note  text,
  added_at timestamptz not null default now()
);

-- 2. 每位家人的進度（一人一列，內容是 JSON）
create table if not exists public.players (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb check (octet_length(data::text) < 300000),
  rev  bigint not null default 1,          -- 每存一次 +1，用來發現「兩台裝置同時改」
  updated_at timestamptz not null default now()
);

-- 3. 全家共用的排行榜電腦玩家（只有一列）
create table if not exists public.world (
  id   smallint primary key default 1 check (id = 1),
  data jsonb not null check (octet_length(data::text) < 1000000),
  rev  bigint not null default 1,
  updated_at timestamptz not null default now()
);

-- 判斷目前登入的人是不是家人：必須用 Google 登入，而且信箱在白名單
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'provider', '') = 'google'
     and exists (select 1 from public.members m
                 where m.email = lower(auth.jwt() ->> 'email'));
$$;

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = ''
as $$ begin new.updated_at := now(); return new; end $$;

drop trigger if exists players_touch on public.players;
create trigger players_touch before update on public.players for each row execute function public.touch_updated_at();
drop trigger if exists world_touch on public.world;
create trigger world_touch before update on public.world for each row execute function public.touch_updated_at();

-- 4. 開啟 RLS：沒有寫規則的動作一律禁止
alter table public.members enable row level security;  -- 沒有任何規則：網頁完全碰不到名單，只能在後台改
alter table public.players enable row level security;
alter table public.world   enable row level security;

drop policy if exists "family can read players" on public.players;
create policy "family can read players" on public.players for select to authenticated using ((select public.is_member()));
drop policy if exists "add my own row" on public.players;
create policy "add my own row" on public.players for insert to authenticated with check (user_id = (select auth.uid()) and (select public.is_member()));
drop policy if exists "change my own row" on public.players;
create policy "change my own row" on public.players for update to authenticated
  using (user_id = (select auth.uid()) and (select public.is_member())) with check (user_id = (select auth.uid()));

drop policy if exists "family can read world" on public.world;
create policy "family can read world" on public.world for select to authenticated using ((select public.is_member()));
drop policy if exists "family can add world" on public.world;
create policy "family can add world" on public.world for insert to authenticated with check ((select public.is_member()));
drop policy if exists "family can change world" on public.world;
create policy "family can change world" on public.world for update to authenticated using ((select public.is_member())) with check ((select public.is_member()));

-- 5. 明確授權（2026 年起新資料表不會自動開放）；沒登入的人什麼都沒有
revoke all on public.members, public.players, public.world from anon, authenticated;
grant usage on schema public to authenticated;
grant select, insert, update on public.players, public.world to authenticated;
revoke all on function public.is_member() from public, anon;
grant execute on function public.is_member() to authenticated;

-- 6. 加入家人（把信箱換掉再執行；之後要加人，重複這一行就好）
-- insert into public.members (email, note) values (lower('someone@gmail.com'), '我') on conflict do nothing;
