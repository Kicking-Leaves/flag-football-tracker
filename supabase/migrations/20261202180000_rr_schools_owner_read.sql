-- Creating a school failed with "new row violates row-level security policy".
--
-- The app inserts a school and reads the new row back (insert ... returning).
-- The read is checked against the select policy, which called
-- rr_school_access(id, ...). That function is stable, so it looks up
-- rr_schools in a snapshot taken before the insert and can't see the new row:
-- the owner couldn't read their own school back.
--
-- The policy now checks ownership on the row itself first, which needs no
-- lookup. Members of the school's teams still read through rr_school_access.

drop policy "rr_schools: owner or members read" on public.rr_schools;

create policy "rr_schools: owner or members read"
  on public.rr_schools for select to authenticated
  using (
    (owner_id = auth.uid() and public.rr_account_active())
    or public.rr_school_access(id, array['admin', 'coach', 'stat_keeper', 'player', 'parent'])
  );
