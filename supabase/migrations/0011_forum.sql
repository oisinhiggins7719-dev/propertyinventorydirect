-- Clerk community forum: threads in sections, replies, and cover requests (a thread with extra fields).
create table if not exists public.forum_threads (
  id uuid primary key default gen_random_uuid(),
  section text not null,
  title text not null,
  body text not null,
  user_id uuid not null,
  author text not null,
  cover jsonb,                       -- cover requests: { date, place, service, fee, status: open|covered }
  pinned boolean not null default false,
  locked boolean not null default false,
  replies int not null default 0,
  last_post_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create table if not exists public.forum_posts (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.forum_threads(id) on delete cascade,
  user_id uuid not null,
  author text not null,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists forum_threads_section on public.forum_threads (section, pinned desc, last_post_at desc);
create index if not exists forum_posts_thread on public.forum_posts (thread_id, created_at);
alter table public.forum_threads enable row level security;
alter table public.forum_posts enable row level security;
grant all on public.forum_threads to service_role;
grant all on public.forum_posts to service_role;
