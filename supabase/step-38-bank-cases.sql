-- Payscribe CRM - Step 38: Bank Cases (recalls, erroneous transactions, fraud reports).
-- Run step-37 first, on its own.
-- Phase 1: email intake, case types, statuses, owner and deadline.
-- Columns marked "later phase" are kept empty for now so deadline alerts,
-- merchant reminders, compliance routing and reports can be added without a
-- schema rewrite.

-- ---------------------------------------------------------------------------
-- Bank partners: the configurable rule for recognising bank emails.
-- An inbound email is a bank case when the sender's domain (or a subdomain of
-- it) is in email_domains, or the sender address is in sender_emails, for an
-- active partner.
-- ---------------------------------------------------------------------------
create table if not exists public.bank_partners (
  partner_id uuid primary key default gen_random_uuid(),
  bank_name text not null unique check (length(trim(bank_name)) > 0),
  email_domains text[] not null default '{}',
  sender_emails text[] not null default '{}',
  -- Optional: hours the bank usually gives us to reply. When set, inbound
  -- cases get bank_deadline = date_received + this many hours.
  default_reply_hours integer check (default_reply_hours is null or default_reply_hours > 0),
  is_active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists set_bank_partners_updated_at on public.bank_partners;
create trigger set_bank_partners_updated_at
before update on public.bank_partners
for each row execute function public.set_updated_at();

-- Starting list. Domains are best guesses: confirm them against real emails
-- in the support inbox and edit them on the Bank Cases > Banks page.
insert into public.bank_partners (bank_name, email_domains) values
  ('9PSB', array['9psb.com.ng']),
  ('Access Bank', array['accessbankplc.com']),
  ('GTBank', array['gtbank.com']),
  ('Zenith Bank', array['zenithbank.com']),
  ('UBA', array['ubagroup.com']),
  ('First Bank', array['firstbanknigeria.com']),
  ('Wema Bank', array['wemabank.com']),
  ('Providus Bank', array['providusbank.com']),
  ('Sterling Bank', array['sterling.ng']),
  ('NIBSS', array['nibss-plc.com.ng'])
on conflict (bank_name) do nothing;

-- ---------------------------------------------------------------------------
-- Cases
-- ---------------------------------------------------------------------------
create sequence if not exists public.bank_cases_seq start 1;

create or replace function public.bank_case_status_rank(case_status text)
returns integer
language sql
immutable
set search_path = public
as $$
  select case case_status
    when 'New' then 1
    when 'Under review' then 2
    when 'Funds held' then 3
    when 'Awaiting merchant' then 4
    when 'Awaiting bank' then 5
    when 'Resolved' then 6
    when 'Closed' then 7
  end;
$$;

create table if not exists public.bank_cases (
  case_id text primary key default public.format_record_id('BC', 'public.bank_cases_seq'),
  case_type text not null
    check (case_type in ('Recall', 'Erroneous transaction', 'Fraud report')),
  erroneous_subtype text
    check (erroneous_subtype in ('Duplicate credit', 'Wrong amount', 'Reversal mismatch', 'Other')),
  status text not null default 'New'
    check (public.bank_case_status_rank(status) is not null),
  outcome text
    check (outcome in ('Returned', 'Partially returned', 'Declined', 'No funds')),
  priority text not null default 'Medium'
    check (priority in ('Low', 'Medium', 'High', 'Critical')),
  source text not null default 'Manual' check (source in ('Manual', 'Email')),
  subject text not null check (length(trim(subject)) > 0),
  summary text,

  -- Source (the bank)
  bank_partner_id uuid references public.bank_partners(partner_id) on delete set null,
  bank_name text,
  bank_contact_email text,
  bank_contact_name text,
  bank_reference text,
  date_received timestamptz not null default now(),
  bank_deadline timestamptz,

  -- Transaction
  session_id text,
  transaction_amount numeric(18, 2) check (transaction_amount is null or transaction_amount >= 0),
  transaction_date timestamptz,
  sender_account_number text,
  sender_account_name text,
  sender_bank text,
  beneficiary_account_number text,
  beneficiary_account_name text,

  -- Our side
  business_id text references public.businesses(business_id) on delete set null,
  business_match_method text,
  virtual_account_number text,
  our_transaction_id text,
  balance_at_receipt numeric(18, 2),

  -- Handling
  owner_id uuid references public.users(user_id) on delete set null,
  amount_held numeric(18, 2) check (amount_held is null or amount_held >= 0),
  held_at timestamptz,
  amount_returned numeric(18, 2) check (amount_returned is null or amount_returned >= 0),
  returned_at date,
  merchant_response text,
  outcome_notes text,
  resolved_at timestamptz,
  closed_at timestamptz,

  -- Inbound email
  type_auto_detected boolean not null default false,
  inbound_email_message_id text,
  inbound_email_thread_id text,

  -- Later phase: alerts, reminders, escalation, compliance routing.
  compliance_routed_at timestamptz,
  deadline_alert_72h_sent_at timestamptz,
  deadline_alert_24h_sent_at timestamptz,
  deadline_missed_alert_sent_at timestamptz,
  merchant_contacted_at timestamptz,
  merchant_reminder_sent_at timestamptz,
  escalated_at timestamptz,

  created_by uuid references public.users(user_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint bank_cases_subtype_only_for_erroneous check (
    erroneous_subtype is null or case_type = 'Erroneous transaction'
  ),
  constraint bank_cases_outcome_when_resolved check (
    (status in ('Resolved', 'Closed')) = (outcome is not null)
  ),
  constraint bank_cases_return_details check (
    outcome is null
    or outcome not in ('Returned', 'Partially returned')
    or (amount_returned is not null and amount_returned > 0 and returned_at is not null)
  )
);

create unique index if not exists idx_bank_cases_inbound_message
on public.bank_cases (inbound_email_message_id)
where inbound_email_message_id is not null;

create index if not exists idx_bank_cases_thread on public.bank_cases (inbound_email_thread_id);
create index if not exists idx_bank_cases_status on public.bank_cases (status);
create index if not exists idx_bank_cases_owner on public.bank_cases (owner_id, status);
create index if not exists idx_bank_cases_business on public.bank_cases (business_id);
create index if not exists idx_bank_cases_partner on public.bank_cases (bank_partner_id);
create index if not exists idx_bank_cases_session on public.bank_cases (session_id);
create index if not exists idx_bank_cases_virtual_account on public.bank_cases (virtual_account_number);
create index if not exists idx_bank_cases_date_received on public.bank_cases (date_received desc);
create index if not exists idx_bank_cases_open_deadline
on public.bank_cases (bank_deadline)
where status not in ('Resolved', 'Closed');

drop trigger if exists set_bank_cases_updated_at on public.bank_cases;
create trigger set_bank_cases_updated_at
before update on public.bank_cases
for each row execute function public.set_updated_at();

-- Status order: forward only (steps may be skipped), except that
-- Awaiting merchant and Awaiting bank may switch back and forth.
-- New cases start at New. Closed cases are locked.
create or replace function public.enforce_bank_case_status_flow()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'New' then
      raise exception 'New bank cases must start with status New';
    end if;
    return new;
  end if;

  if old.status = 'Closed'
    and (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
    raise exception 'Closed bank cases cannot be edited';
  end if;

  if new.status is distinct from old.status then
    if not (
      public.bank_case_status_rank(new.status) > public.bank_case_status_rank(old.status)
      or (old.status = 'Awaiting merchant' and new.status = 'Awaiting bank')
      or (old.status = 'Awaiting bank' and new.status = 'Awaiting merchant')
    ) then
      raise exception 'A bank case cannot move from % to %', old.status, new.status;
    end if;

    if new.status = 'Funds held' and new.held_at is null then
      new.held_at := now();
    end if;
    if new.status = 'Resolved' and new.resolved_at is null then
      new.resolved_at := now();
    end if;
    if new.status = 'Closed' then
      new.resolved_at := coalesce(new.resolved_at, now());
      new.closed_at := now();
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_bank_case_status_flow on public.bank_cases;
create trigger enforce_bank_case_status_flow
before insert or update on public.bank_cases
for each row execute function public.enforce_bank_case_status_flow();

-- ---------------------------------------------------------------------------
-- Emails on a case (inbound now; outbound replies in a later phase).
-- ---------------------------------------------------------------------------
create table if not exists public.bank_case_emails (
  email_id uuid primary key default gen_random_uuid(),
  case_id text not null references public.bank_cases(case_id) on delete cascade,
  direction text not null default 'Inbound' check (direction in ('Inbound', 'Outbound')),
  provider text not null,
  provider_message_id text not null unique,
  provider_thread_id text,
  from_email text not null,
  from_name text,
  to_emails text,
  subject text not null,
  body_text text not null,
  body_html text,
  received_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_bank_case_emails_case on public.bank_case_emails (case_id, received_at);

-- ---------------------------------------------------------------------------
-- Evidence attachments (files live in the private bank-case-attachments bucket).
-- ---------------------------------------------------------------------------
create table if not exists public.bank_case_attachments (
  attachment_id uuid primary key default gen_random_uuid(),
  case_id text not null references public.bank_cases(case_id) on delete cascade,
  email_id uuid references public.bank_case_emails(email_id) on delete set null,
  category text not null default 'Other'
    check (category in ('Bank letter', 'Statement', 'Merchant document', 'Our reply', 'Other')),
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  storage_path text not null unique,
  upload_status text not null default 'Uploaded' check (upload_status in ('Pending', 'Uploaded')),
  uploaded_by uuid references public.users(user_id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_bank_case_attachments_case on public.bank_case_attachments (case_id);

-- ---------------------------------------------------------------------------
-- Timeline: creation, status changes, notes, emails. Feeds later reports.
-- ---------------------------------------------------------------------------
create table if not exists public.bank_case_events (
  event_id uuid primary key default gen_random_uuid(),
  case_id text not null references public.bank_cases(case_id) on delete cascade,
  event_type text not null
    check (event_type in ('Created', 'Status changed', 'Note', 'Email received', 'Attachment added', 'Updated')),
  from_status text,
  to_status text,
  note text,
  actor_id uuid references public.users(user_id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_bank_case_events_case on public.bank_case_events (case_id, created_at);

create or replace function public.log_bank_case_status_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.bank_case_events (case_id, event_type, to_status, actor_id)
    values (new.case_id, 'Created', new.status, auth.uid());
  elsif new.status is distinct from old.status then
    insert into public.bank_case_events (case_id, event_type, from_status, to_status, actor_id)
    values (new.case_id, 'Status changed', old.status, new.status, auth.uid());
  end if;
  return new;
end;
$$;

-- Only the trigger should run this; keep it out of the public API.
revoke execute on function public.log_bank_case_status_event() from public, anon, authenticated;

drop trigger if exists log_bank_case_status_event on public.bank_cases;
create trigger log_bank_case_status_event
after insert or update on public.bank_cases
for each row execute function public.log_bank_case_status_event();

-- Inbound email audit trail: record which bank case an email went to.
alter table public.inbound_email_events
  add column if not exists bank_case_id text references public.bank_cases(case_id) on delete set null;

-- ---------------------------------------------------------------------------
-- Storage bucket (private; reads and writes go through the server).
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bank-case-attachments',
  'bank-case-attachments',
  false,
  20971520,
  array[
    'application/pdf',
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic',
    'text/plain', 'text/csv',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'message/rfc822', 'application/vnd.ms-outlook',
    'application/zip', 'application/octet-stream'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.bank_partners enable row level security;
alter table public.bank_cases enable row level security;
alter table public.bank_case_emails enable row level security;
alter table public.bank_case_attachments enable row level security;
alter table public.bank_case_events enable row level security;

-- Bank partners: anyone on Bank Cases can see the list; changing the
-- detection rule needs Settings edit rights (it also changes ticket routing).
drop policy if exists "bank_partners_select" on public.bank_partners;
drop policy if exists "bank_partners_insert" on public.bank_partners;
drop policy if exists "bank_partners_update" on public.bank_partners;
drop policy if exists "bank_partners_delete" on public.bank_partners;
create policy "bank_partners_select" on public.bank_partners
for select to authenticated using (public.can_view_module('Bank Cases'));
create policy "bank_partners_insert" on public.bank_partners
for insert to authenticated with check (public.can_edit_module('Settings'));
create policy "bank_partners_update" on public.bank_partners
for update to authenticated
using (public.can_edit_module('Settings'))
with check (public.can_edit_module('Settings'));
create policy "bank_partners_delete" on public.bank_partners
for delete to authenticated using (public.current_user_is_super_admin());

drop policy if exists "bank_cases_select" on public.bank_cases;
drop policy if exists "bank_cases_insert" on public.bank_cases;
drop policy if exists "bank_cases_update" on public.bank_cases;
drop policy if exists "bank_cases_delete" on public.bank_cases;
create policy "bank_cases_select" on public.bank_cases
for select to authenticated using (public.can_view_module('Bank Cases'));
create policy "bank_cases_insert" on public.bank_cases
for insert to authenticated with check (public.can_create_module('Bank Cases'));
create policy "bank_cases_update" on public.bank_cases
for update to authenticated
using (public.can_edit_module('Bank Cases'))
with check (public.can_edit_module('Bank Cases'));
create policy "bank_cases_delete" on public.bank_cases
for delete to authenticated using (public.can_delete_module('Bank Cases'));

-- Emails are written by the inbound webhook (service role) only.
drop policy if exists "bank_case_emails_select" on public.bank_case_emails;
drop policy if exists "bank_case_emails_insert_service_only" on public.bank_case_emails;
drop policy if exists "bank_case_emails_update_service_only" on public.bank_case_emails;
drop policy if exists "bank_case_emails_delete" on public.bank_case_emails;
create policy "bank_case_emails_select" on public.bank_case_emails
for select to authenticated using (public.can_view_module('Bank Cases'));
create policy "bank_case_emails_insert_service_only" on public.bank_case_emails
for insert to authenticated with check (false);
create policy "bank_case_emails_update_service_only" on public.bank_case_emails
for update to authenticated using (false) with check (false);
create policy "bank_case_emails_delete" on public.bank_case_emails
for delete to authenticated using (public.current_user_is_super_admin());

drop policy if exists "bank_case_attachments_select" on public.bank_case_attachments;
drop policy if exists "bank_case_attachments_insert" on public.bank_case_attachments;
drop policy if exists "bank_case_attachments_update" on public.bank_case_attachments;
drop policy if exists "bank_case_attachments_delete" on public.bank_case_attachments;
create policy "bank_case_attachments_select" on public.bank_case_attachments
for select to authenticated using (public.can_view_module('Bank Cases'));
create policy "bank_case_attachments_insert" on public.bank_case_attachments
for insert to authenticated
with check (public.can_edit_module('Bank Cases') or public.can_create_module('Bank Cases'));
create policy "bank_case_attachments_update" on public.bank_case_attachments
for update to authenticated
using (public.can_edit_module('Bank Cases'))
with check (public.can_edit_module('Bank Cases'));
create policy "bank_case_attachments_delete" on public.bank_case_attachments
for delete to authenticated using (public.can_delete_module('Bank Cases'));

drop policy if exists "bank_case_events_select" on public.bank_case_events;
drop policy if exists "bank_case_events_insert" on public.bank_case_events;
drop policy if exists "bank_case_events_delete" on public.bank_case_events;
create policy "bank_case_events_select" on public.bank_case_events
for select to authenticated using (public.can_view_module('Bank Cases'));
create policy "bank_case_events_insert" on public.bank_case_events
for insert to authenticated
with check (
  (public.can_edit_module('Bank Cases') or public.can_create_module('Bank Cases'))
  and actor_id = auth.uid()
);
create policy "bank_case_events_delete" on public.bank_case_events
for delete to authenticated using (public.current_user_is_super_admin());

-- ---------------------------------------------------------------------------
-- Give existing staff a Bank Cases permission row (all off). New staff get
-- one automatically from create_default_permissions_for_user().
-- ---------------------------------------------------------------------------
insert into public.permissions (user_id, module)
select u.user_id, 'Bank Cases'::public.crm_module
from public.users u
on conflict (user_id, module) do nothing;
