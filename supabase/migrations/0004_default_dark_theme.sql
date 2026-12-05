-- Make dark theme the default for new profiles.
alter table public.profiles
  alter column theme set default 'dark';

-- Optional: uncomment and run once if you want to switch existing 'light' profiles to 'dark'.
-- update public.profiles set theme = 'dark' where theme = 'light';
