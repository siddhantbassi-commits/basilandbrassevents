-- Optional event details (beyond the brief): when and where. Adds to the schema; never edits an earlier migration.
-- Every column is nullable: a run uploaded without the optional Event sheet columns has all of them null and behaves exactly as before.
--  * event_start: the start instant (a date-only event stores midnight IST of that day); event_date_only: no time of day was given.
--  * event_duration_minutes: 15 to 1440 (the code uses 180 when null).
--  * venue_name, venue_address, dress_code, event_notes: one clean line each, with the length caps the roster reader applies.
-- The CHECKs repeat the rules in the database, so a bug in code cannot store a multi-line value (a header or calendar
-- injection vector) or an absurd duration.

alter table runs add column if not exists event_start timestamptz;
alter table runs add column if not exists event_date_only boolean;
alter table runs add column if not exists event_duration_minutes integer;
alter table runs add column if not exists venue_name text;
alter table runs add column if not exists venue_address text;
alter table runs add column if not exists dress_code text;
alter table runs add column if not exists event_notes text;

alter table runs add constraint runs_event_duration_chk check (event_duration_minutes is null or event_duration_minutes between 15 and 1440);
alter table runs add constraint runs_event_date_only_chk check (event_date_only is null or event_start is not null);
alter table runs add constraint runs_venue_name_chk check (venue_name is null or (char_length(venue_name) between 1 and 120 and venue_name !~ '[[:cntrl:]]'));
alter table runs add constraint runs_venue_address_chk check (venue_address is null or (char_length(venue_address) between 1 and 240 and venue_address !~ '[[:cntrl:]]'));
alter table runs add constraint runs_dress_code_chk check (dress_code is null or (char_length(dress_code) between 1 and 80 and dress_code !~ '[[:cntrl:]]'));
alter table runs add constraint runs_event_notes_chk check (event_notes is null or (char_length(event_notes) between 1 and 500 and event_notes !~ '[[:cntrl:]]'));
