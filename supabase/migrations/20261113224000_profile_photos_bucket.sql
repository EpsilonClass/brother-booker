-- The ProfilePhotos bucket was created in the dashboard on 2026-11-13.
-- Recorded here so a fresh database (local dev, a new project) matches production.
insert into storage.buckets (id, name, public)
values ('ProfilePhotos', 'ProfilePhotos', false)
on conflict (id) do nothing;
