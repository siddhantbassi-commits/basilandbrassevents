-- Service layer support (Agent B). Adds to the foundation schema; never edits it.
--  * mail that belongs to no run (unmatched inbound, roster-problem notices to a host) needs messages.run_id to be nullable
--  * a per-message claim so two workers can never send the same queued message
--  * inbound mail is processed exactly once (processed_at) and late replies are marked
--  * a second, database-level guard: nothing is ever addressed to someone who is not the run's host or one of its guests

alter table messages alter column run_id drop not null;
alter table messages add column if not exists claimed_until timestamptz;
alter table messages add column if not exists processed_at timestamptz;
alter table messages add column if not exists late boolean not null default false;

-- one stored copy of an inbound mail that matched no run
create unique index if not exists messages_in_orphan_once
  on messages (provider_message_id) where direction = 'IN' and run_id is null and provider_message_id is not null;
create index if not exists messages_unprocessed_idx on messages (run_id) where direction = 'IN' and processed_at is null;
create index if not exists messages_pending_out_idx on messages (status) where direction = 'OUT' and status in ('queued', 'failed');
create index if not exists messages_orphans_idx on messages (created_at desc) where run_id is null;

create or replace function guard_recipient() returns trigger language plpgsql as $$
begin
  if new.direction = 'OUT' and new.run_id is not null then
    if lower(trim(new.to_addr)) <> (select lower(trim(r.host_email)) from runs r where r.id = new.run_id)
       and not exists (select 1 from guests g where g.run_id = new.run_id and lower(trim(g.email)) = lower(trim(new.to_addr))) then
      raise exception 'recipient % is neither the host nor a guest of this run', new.to_addr using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists messages_recipient_guard on messages;
create trigger messages_recipient_guard before insert on messages for each row execute function guard_recipient();
