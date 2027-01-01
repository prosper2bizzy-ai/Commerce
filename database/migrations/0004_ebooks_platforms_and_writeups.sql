-- 0004: Ebooks category, consultation platforms, and 1,000-character match write-ups.
-- Safe to run more than once.

alter table public.consultations
  add column if not exists platforms text[] not null default '{}';

alter table public.consultations
  add column if not exists other_platform text;

alter table public.consultations
  add column if not exists found_at timestamptz;

-- note was unbounded text. Keep it as text (so older short varchar limits are lifted)
-- and cap it at 1,000 characters to match the admin write-up box.
alter table public.consultation_results
  alter column note type text;

alter table public.consultation_results
  drop constraint if exists consultation_results_note_len;

alter table public.consultation_results
  add constraint consultation_results_note_len
  check (note is null or char_length(note) <= 1000);

insert into public.categories (name, slug, icon, sort_order)
select 'Ebooks', 'ebooks', 'book', 50
where not exists (select 1 from public.categories where slug = 'ebooks');

insert into public.categories (name, slug, icon, parent_id, sort_order)
select v.name, v.slug, 'book', parent.id, v.sort_order
from (
  values
    ('Business & Money', 'ebooks-business-money', 0),
    ('Self-Development', 'ebooks-self-development', 1),
    ('Education & Exam Prep', 'ebooks-education-exam', 2),
    ('Health & Fitness', 'ebooks-health-fitness', 3),
    ('Technology & Skills', 'ebooks-technology-skills', 4),
    ('Fiction & Stories', 'ebooks-fiction-stories', 5)
) as v(name, slug, sort_order)
join public.categories parent on parent.slug = 'ebooks'
where not exists (select 1 from public.categories existing where existing.slug = v.slug);
