-- The job runner's heartbeat (2026-12-11). Run ONCE in the Supabase SQL editor,
-- after migration 0040, with the two values filled in. Not a migration: it
-- holds the app's address and a secret, which do not belong in git.
--
-- Start, every finished job and the open workspace already start the runner
-- (/api/jobs/run) on their own. This cron is the safety net that makes the
-- workflow independent of any browser: every minute it calls the runner, which
-- takes whatever is ready — a job whose server died, a retry whose time came.
--
-- Same secret as CRON_SECRET in Vercel. (On a Vercel Pro plan a Vercel Cron on
-- GET /api/jobs/run, "* * * * *", does the same job; one of the two is enough.)

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. The secret, kept in Vault rather than in the job's text.
select vault.create_secret('<CRON_SECRET>', 'agxp_cron_secret')
  where not exists (select 1 from vault.secrets where name = 'agxp_cron_secret');

-- 2. Every minute: POST https://<your-app>/api/jobs/run
select cron.unschedule('agxp-job-runner') where exists (select 1 from cron.job where jobname = 'agxp-job-runner');
select cron.schedule('agxp-job-runner', '* * * * *', $$
  select net.http_post(
    url := 'https://<your-app>/api/jobs/run',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'agxp_cron_secret'),
      'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000)
$$);

-- Check: the job is there, and its last runs.
select jobname, schedule, active from cron.job where jobname = 'agxp-job-runner';
select status, return_message, start_time from cron.job_run_details
  where jobid = (select jobid from cron.job where jobname = 'agxp-job-runner')
  order by start_time desc limit 5;
