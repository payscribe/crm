-- Closed leads (won, lost or converted) have no follow-up date. Enforced here
-- so every path is covered: the lead forms, the stage/status move, linking a
-- business, CSV import and communication logs (which copy their follow-up date
-- to the lead). Keep the rule in step with lib/leads/status.ts.

-- Same change as step-36, which was never run on the live project. Safe to repeat.
alter table public.leads
  alter column next_followup_date drop not null;

create or replace function public.clear_closed_lead_followup()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.stage::text in ('Converted', 'Closed Lost')
    or new.status::text in ('Closed Won', 'Closed Lost') then
    new.next_followup_date := null;
  end if;
  return new;
end;
$$;

drop trigger if exists clear_closed_lead_followup on public.leads;
create trigger clear_closed_lead_followup
before insert or update on public.leads
for each row execute function public.clear_closed_lead_followup();

-- Clear dates already on closed leads. Reports count leads won or lost this
-- month by updated_at, so keep it unchanged while doing this.
alter table public.leads disable trigger set_leads_updated_at;
update public.leads
set next_followup_date = null
where next_followup_date is not null
  and (stage::text in ('Converted', 'Closed Lost')
    or status::text in ('Closed Won', 'Closed Lost'));
alter table public.leads enable trigger set_leads_updated_at;
