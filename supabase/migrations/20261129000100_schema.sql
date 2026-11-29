-- Curtain Call: foundation schema (owner: Agent B may ADD later migrations; do not rewrite this one).
-- Works on Supabase Postgres and on PGlite (tests). No extensions required (gen_random_uuid is built in).

create table runs (
  id uuid primary key default gen_random_uuid(),
  short_code text not null unique check (short_code ~ '^[a-z0-9]{6}$'),
  event_id text not null,
  event_name text not null,
  venue_capacity integer not null check (venue_capacity > 0),
  host_email text not null,
  reminder_gap_minutes integer not null check (reminder_gap_minutes > 0),
  rsvp_window_minutes integer not null check (rsvp_window_minutes > 0),
  started_at timestamptz not null default now(),
  closes_at timestamptz not null,
  phase text not null default 'OPEN' check (phase in ('OPEN', 'CLOSING', 'CLOSED', 'CANCELLED')),
  closed_at timestamptz,
  mail_mode text not null default 'live' check (mail_mode in ('live', 'sandbox')),
  clock_speed numeric not null default 1 check (clock_speed >= 1 and clock_speed <= 600),
  source text,
  client_key text,
  warnings jsonb not null default '[]'::jsonb,
  outcome jsonb,                       -- frozen FinalOutcome once CLOSED
  lease_until timestamptz,
  lease_owner text,
  created_at timestamptz not null default now(),
  check (closes_at > started_at)
);
create index runs_open_idx on runs (phase) where phase in ('OPEN', 'CLOSING');
create index runs_event_idx on runs (event_id, created_at desc);

create table guests (
  run_id uuid not null references runs (id) on delete cascade,
  idx integer not null check (idx > 0),
  guest_id text not null,
  name text not null,
  email text not null,
  vip boolean not null default false,
  do_not_contact boolean not null default false,
  bounced_at timestamptz,
  primary key (run_id, guest_id),
  unique (run_id, idx)
);
create index guests_email_idx on guests (run_id, lower(email));

create table messages (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references runs (id) on delete cascade,
  guest_id text,
  direction text not null check (direction in ('OUT', 'IN')),
  kind text not null,
  seq integer not null default 0,
  to_addr text not null default '',
  from_addr text not null default '',
  subject text not null default '',
  body text not null default '',
  html text,
  status text not null check (status in ('queued', 'sent', 'sandboxed', 'failed', 'received', 'ignored')),
  provider_message_id text,
  in_reply_to text,
  error text,
  attempts integer not null default 0,
  scheduled_at timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  -- the limits from the brief, enforced by the database and not only by code
  check (kind <> 'REMINDER' or seq between 1 and 2),
  check (kind <> 'CLARIFY' or seq = 1),
  check (kind <> 'INITIAL' or seq = 0),
  foreign key (run_id, guest_id) references guests (run_id, guest_id) on delete cascade
);
-- one outbound message per (run, guest, kind, seq): a duplicate tick cannot send twice
create unique index messages_out_once on messages (run_id, coalesce(guest_id, ''), kind, seq) where direction = 'OUT';
-- one stored copy per inbound provider message id
create unique index messages_in_once on messages (run_id, provider_message_id) where direction = 'IN' and provider_message_id is not null;
create index messages_run_idx on messages (run_id, created_at);
create index messages_queue_idx on messages (status, scheduled_at) where status = 'queued';

create table readings (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references runs (id) on delete cascade,
  guest_id text not null,
  message_id uuid references messages (id) on delete set null,
  at timestamptz not null,
  intent text not null check (intent in ('COMING', 'DECLINING', 'UNCLEAR', 'OPT_OUT', 'AUTO_REPLY')),
  extra_seats integer check (extra_seats is null or extra_seats between 0 and 50),
  extra_seats_ambiguous boolean not null default false,
  dietary jsonb not null default '[]'::jsonb,
  confidence numeric not null check (confidence between 0 and 1),
  source text not null check (source in ('gemini', 'rules', 'api')),
  model text,
  rationale text not null default '',
  created_at timestamptz not null default now(),
  foreign key (run_id, guest_id) references guests (run_id, guest_id) on delete cascade
);
create index readings_run_idx on readings (run_id, guest_id, at);

create table host_overrides (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references runs (id) on delete cascade,
  guest_id text not null,
  seats integer not null check (seats between 1 and 60),
  reason text not null check (length(trim(reason)) >= 3),
  at timestamptz not null default now(),
  foreign key (run_id, guest_id) references guests (run_id, guest_id) on delete cascade
);

create table audit (
  id bigint generated always as identity primary key,
  run_id uuid references runs (id) on delete cascade,
  guest_id text,
  at timestamptz not null default now(),
  actor text not null check (actor in ('system', 'host', 'gemini', 'rules', 'api', 'cron')),
  action text not null,
  reason text,
  detail jsonb not null default '{}'::jsonb
);
create index audit_run_idx on audit (run_id, id);

create table ai_calls (
  id bigint generated always as identity primary key,
  run_id uuid references runs (id) on delete cascade,
  guest_id text,
  at timestamptz not null default now(),
  model text not null,
  prompt_version text,
  ok boolean not null,
  prompt_tokens integer not null default 0,
  output_tokens integer not null default 0,
  latency_ms integer not null default 0,
  error text
);

create table kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table rate_limits (
  key text not null,
  bucket bigint not null,
  count integer not null default 0,
  primary key (key, bucket)
);

-- ---------------------------------------------------------------- guarantees in the database

-- Nobody who declined or asked to be left alone is emailed again, whatever the code does.
create function guard_no_contact() returns trigger language plpgsql as $$
begin
  if new.direction = 'OUT' and new.guest_id is not null and new.status <> 'failed' then
    if exists (select 1 from guests g where g.run_id = new.run_id and g.guest_id = new.guest_id and g.do_not_contact) then
      raise exception 'guest % is do-not-contact', new.guest_id using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger messages_no_contact before insert on messages for each row execute function guard_no_contact();

-- History is append-only.
create function forbid_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'P0001';
end $$;
create trigger audit_append_only before update or delete on audit for each row execute function forbid_change();
create trigger readings_append_only before update or delete on readings for each row execute function forbid_change();
create trigger overrides_append_only before update or delete on host_overrides for each row execute function forbid_change();

-- Row level security on everything, with no policy: the anon and authenticated roles can read and write nothing.
alter table runs enable row level security;
alter table guests enable row level security;
alter table messages enable row level security;
alter table readings enable row level security;
alter table host_overrides enable row level security;
alter table audit enable row level security;
alter table ai_calls enable row level security;
alter table kv enable row level security;
alter table rate_limits enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon';
    execute 'revoke all on all functions in schema public from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema public from authenticated';
    execute 'revoke all on all functions in schema public from authenticated';
  end if;
end $$;
