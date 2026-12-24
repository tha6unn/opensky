-- The approvals queue. It has its own schema, which the public API doesn't
-- serve. Only the Edge Function and people with database access can use it.
create schema if not exists opensky;
revoke all on schema opensky from public, anon, authenticated;

create table opensky.devices (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('pc', 'phone')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  name text not null default '' check (length(name) <= 80),
  approved boolean not null default false,
  credential text,
  public_key text,
  algorithm integer,
  push jsonb,
  away_until timestamptz,
  pairing_until timestamptz,
  seen_at timestamptz,
  created_at timestamptz not null default now()
);
create table opensky.tasks (
  id uuid primary key default gen_random_uuid(),
  project text not null check (length(project) between 1 and 80),
  title text not null check (length(title) between 1 and 120),
  words text not null check (octet_length(words) between 1 and 7000),
  state text not null default 'waiting' check (state in (
    'waiting', 'approved', 'declined', 'working', 'asking', 'done', 'reply',
    'note', 'missed', 'notice', 'paused', 'stopped')),
  result text not null default '' check (length(result) <= 4000),
  told text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on opensky.tasks (updated_at desc);
create table opensky.answers (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references opensky.tasks on delete cascade,
  act text not null check (act in ('start', 'carry', 'stop', 'away:off')),
  signed jsonb,
  created_at timestamptz not null default now()
);
create table opensky.settings (
  only_row boolean primary key default true check (only_row),
  push_public text not null,
  push_private text not null
);
alter table opensky.devices enable row level security;
alter table opensky.tasks enable row level security;
alter table opensky.answers enable row level security;
alter table opensky.settings enable row level security;
revoke all on all tables in schema opensky from public, anon, authenticated;

-- What a project calls. It can propose a task, never approve one.
create function opensky.add_task(project text, title text, words text)
returns uuid language sql set search_path = '' as $$
  insert into opensky.tasks (project, title, words)
  values (trim(project), trim(title), trim(replace(words, E'\r', '')))
  returning id;
$$;
revoke all on function opensky.add_task from public, anon, authenticated;
