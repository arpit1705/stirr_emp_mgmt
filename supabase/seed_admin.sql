-- Create the café's fixed admin login. Run in Supabase Dashboard → SQL Editor
-- AFTER the migration. Run it again any time to change the admin's login or
-- password (it updates the single admin account; it never creates a second one).
--
-- Edit the values in the SQL Editor only. Do NOT commit a real password to git:
-- this repository may be public.

select public.app_seed_admin(
  p_login        => 'admin',
  p_password     => 'CHANGE-ME-BEFORE-RUNNING',  -- at least 10 characters
  p_display_name => 'Café Manager',
  p_cafe_name    => 'Stirr Café',                -- used only when the café is first created
  p_time_zone    => 'Asia/Kolkata'               -- used only when the café is first created
);
