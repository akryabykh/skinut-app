-- Read-only verification before and after the manual migration.
-- No project names, expenses, profiles or link tokens are exported.
select jsonb_build_object(
  'projects',(select count(*) from public.app_projects),
  'memberships',(select count(*) from public.project_members),
  'profiles',(select count(*) from public.profiles),
  'expenses',(select coalesce(sum(case when jsonb_typeof(payload->'expenses')='array' then jsonb_array_length(payload->'expenses') else 0 end),0) from public.app_projects),
  'payload_fingerprint',(select md5(string_agg(id::text||':'||md5(payload::text),',' order by id)) from public.app_projects),
  'project_index',to_regprocedure('public.get_project_index()')::text,
  'project_snapshot',to_regprocedure('public.get_project_snapshot(uuid,uuid)')::text,
  'realtime_send',to_regprocedure('realtime.send(jsonb,text,text,boolean)')::text
) as verification;
-- Captured before changes on 2026-12-16:
-- projects=25, expenses=113, memberships=29, profiles=11
-- payload_fingerprint=1ad863f13f136ed822e9a92bf4bbc724
-- project_index=NULL, project_snapshot=NULL
-- Compare in a period with no user writes. A hash change while users edit
-- is not itself evidence of loss; inspect any unexpected difference.
