-- Event-night check-in (beyond the brief). Adds to the schema; never edits an earlier migration.
--  * guests.arrived: how many people of a party are at the door (0 .. seats). guests.arrived_at: when it last changed.
--  * Check-in changes nothing about seating, the Final headcount or any email: it only counts people through the door.
--  * A trigger repeats the rules in the database, so a bug in code cannot break them:
--      - arrived can change only once the run is CLOSED (the seats are frozen in runs.outcome by then);
--      - only a guest whose frozen final status is ATTENDING can have arrived > 0;
--      - arrived can never exceed the seats the party holds in the frozen outcome, and can never go below 0 (CHECK).
--    The seats of a guest are the `seats` of that guest's row in runs.outcome (rows[].guestId / .status / .seats).
--  * This feature queues no message and writes no row in `messages`: nothing here can send an email.

alter table guests add column if not exists arrived integer not null default 0 check (arrived >= 0);
alter table guests add column if not exists arrived_at timestamptz;

create or replace function guard_arrived() returns trigger language plpgsql as $$
declare
  r_phase text;
  r_outcome jsonb;
  held integer;
begin
  if tg_op = 'INSERT' then
    if new.arrived <> 0 then
      raise exception 'a guest cannot arrive before the run is closed' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if new.arrived is not distinct from old.arrived then
    return new;
  end if;

  select r.phase, r.outcome into r_phase, r_outcome from runs r where r.id = new.run_id;
  if r_phase is distinct from 'CLOSED' then
    raise exception 'check-in is only possible once the run is closed' using errcode = 'P0001';
  end if;

  if new.arrived > 0 then
    select (e ->> 'seats')::integer into held
      from jsonb_array_elements(case when jsonb_typeof(r_outcome -> 'rows') = 'array' then r_outcome -> 'rows' else '[]'::jsonb end) e
     where e ->> 'guestId' = new.guest_id and e ->> 'status' = 'ATTENDING'
     limit 1;
    if held is null then
      raise exception 'guest % is not attending, so cannot be checked in', new.guest_id using errcode = 'P0001';
    end if;
    if new.arrived > held then
      raise exception 'guest % holds % seats, cannot have % arrived', new.guest_id, held, new.arrived using errcode = 'P0001';
    end if;
  else
    new.arrived_at := null;
  end if;
  return new;
end $$;

drop trigger if exists guests_arrived_guard on guests;
create trigger guests_arrived_guard before insert or update of arrived on guests for each row execute function guard_arrived();
