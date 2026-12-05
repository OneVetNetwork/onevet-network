import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const owner = '10000000-0000-4000-8000-000000000001'
const caregiver = '10000000-0000-4000-8000-000000000002'
const manager = '10000000-0000-4000-8000-000000000003'
const veteran = '10000000-0000-4000-8000-000000000004'
const users = [owner, caregiver, manager, veteran]
const sessions = users.map((_, index) => '20000000-0000-4000-8000-00000000000' + (index + 1))
const emails = ['owner@example.test', 'caregiver@example.test', 'manager@example.test', 'veteran@example.test']
const rows = [{program_id:1, reason_for_match:'Matches housing.', match_score:100}]
const referrals = 'select id,program_id,status,updated_at from public.referrals'
const recs = 'select program_id from public.recommendations'
async function query(sql, params) { return (await db.query(sql, params)).rows }
async function login(id) {
  await db.exec('reset role')
  await query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({sub:id,session_id:sessions[users.indexOf(id)]})])
  await db.exec('set role authenticated')
}
async function setRole(id, role) {
  await db.exec('reset role')
  await query('update public.user_profiles set account_role=$2 where id=$1', [id, role])
}
async function share(email = null, revoke = null) {
  return (await query('select public.manage_recommendation_shares(1,$1,$2) as shares', [email, revoke]))[0].shares
}
async function add(program = 1) {
  return (await query('select public.add_support_plan_program(1,$1) as result', [program]))[0].result
}

await db.exec(`
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text unique, email_confirmed_at timestamptz);
  create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users on delete cascade);
  alter table auth.users enable row level security;
  alter table auth.sessions enable row level security;
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
  $$;
  create function auth.uid() returns uuid language sql stable as $$
    select (auth.jwt()->>'sub')::uuid
  $$;
  grant usage on schema auth to authenticated;
`)
await db.exec(await readFile('supabase/migrations/20261103222229_remote_schema.sql', 'utf8'))
await db.exec(`
  insert into public.service_categories(slug,name) values ('housing','Housing'), ('behavioral_health','Behavioral Health');
  insert into public.organizations(name,organization_type) values ('Example nonprofit','nonprofit');
  insert into public.programs(name,organization_id,status) values ('Housing program',1,'published'),
    ('Archived program',1,'archived'), ('Unrelated program',1,'published');
  insert into public.program_categories values (1,1);
  insert into public.program_service_areas(program_id,area_type) values (1,'nationwide');
  insert into public.eligibility_criteria(program_id,criterion_name,criterion_description)
    values (1,'Eligibility','See provider criteria');
`)
const catalogTables = ['organizations', 'programs', 'service_categories', 'program_categories', 'program_service_areas', 'eligibility_criteria']
const catalogRows = await Promise.all(catalogTables.map(table => query('select * from public.' + table + ' order by 1')))

for (const name of ['20261205025945_phase1_veteran_profiles.sql',
                    '20261205045551_phase2_needs_assessment.sql','20261205063203_phase3_recommendations.sql',
                    '20261205072238_phase4_veteran_actions.sql']) {
  await db.exec(await readFile('supabase/migrations/' + name, 'utf8'))
}
for (const [index,id] of users.entries()) {
  await query('insert into auth.users values ($1,$2,now())', [id, emails[index]])
  await query('insert into auth.sessions values ($1,$2)', [sessions[index],id])
}
await setRole(caregiver,'caregiver')
await setRole(manager,'case_manager')
await query("insert into public.needs_assessments(user_id,preferred_state_code,local_only) values($1,'CA',true)", [owner])
await query('insert into public.assessment_needs values (1,1)')
await db.exec('set role service_role')
await query('select public.replace_recommendations(1,$1,$2)', [owner,JSON.stringify(rows)])

await db.exec('reset role')
await db.exec(await readFile('supabase/migrations/20261205074244_phase5_roles_and_administration.sql', 'utf8'))
assert.deepEqual(await Promise.all(catalogTables.map(table => query('select * from public.' + table + ' order by 1'))), catalogRows,
  'Applying all five migrations preserves the existing catalog records.')
const admin = '10000000-0000-4000-8000-000000000005'
users.push(admin)
sessions.push('20000000-0000-4000-8000-000000000005')
await query("insert into auth.users values ($1,'admin@example.test',now())", [admin])
await query('insert into auth.sessions values ($1,$2)', [sessions[4],admin])
await setRole(admin,'admin')

const adminRecords = (kind, id = null) => query('select public.admin_records($1,$2) as data', [kind,id]).then(result => result[0].data)
const adminWrite = (action, id, data) => query('select public.admin_write($1,$2,$3) as data', [action,id,JSON.stringify(data)]).then(result => result[0].data)
const consent = (recipient, access, assessment = 1) => query('select public.manage_referral_access($1,$2,$3) as data', [assessment,recipient,access]).then(result => result[0].data)
const progress = (referral = null, status = null, assessment = 1) => query('select public.shared_referral_progress($1,$2,$3) as data', [assessment,referral,status]).then(result => result[0].data)
const report = (program, reason) => query('select public.submit_program_report($1,$2) as data', [program,reason]).then(result => result[0].data)
const deletion = (confirm) => query('select public.delete_private_data($1) as data', [confirm]).then(result => result[0].data)
const provider = (action, id = null, data = {}) => query('select public.provider_portal($1,$2,$3) as data',
  [action,id,JSON.stringify(data)]).then(result => result[0].data)
const orgShare = (share, orgId, referral = 1) => query('select public.share_referral_with_organization($1,$2,$3) as data',
  [referral,share,orgId]).then(result => result[0].data)

await db.exec('set role anon')
await assert.rejects(adminRecords('programs'), {code:'42501'})
await assert.rejects(report(1,'broken_link'), {code:'42501'})
for (const actor of [owner, caregiver, manager, veteran]) {
  await login(actor)
  await assert.rejects(adminRecords('accounts'), {code:'42501'})
  await assert.rejects(adminRecords('programs',2), {code:'42501'})
  await assert.rejects(adminWrite('save_organization',null,{name:'Unauthorized',organization_type:'other'}), {code:'42501'})
  await assert.rejects(provider('programs'), {code:'42501'})
  await assert.rejects(query("update public.user_profiles set account_role = 'admin' where id = $1", [actor]), {code:'42501'})
  await assert.rejects(query("update public.user_profiles set account_status = 'suspended' where id = $1", [actor]), {code:'42501'})
  await assert.rejects(query('update public.user_profiles set organization_id = 1 where id = $1', [actor]), {code:'42501'})
  await assert.rejects(query('select * from public.program_reports'), {code:'42501'})
  await assert.rejects(query('select * from public.admin_audit_events'), {code:'42501'})
  const other = actor === owner ? veteran : owner
  assert.deepEqual(await query('select first_name from public.user_profiles where id = $1', [other]), [])
}
await login(owner)
assert.deepEqual(await report(1,'broken_link'), {received:true})
assert.deepEqual(await report(1,'broken_link'), {received:true})
await assert.rejects(report(2,'broken_link'), {code:'P0002'})
await assert.rejects(report(1,'bad reason'), {code:'22023'})
await login(admin)
const { id: org } = await adminWrite('save_organization',null,{name:'New nonprofit',organization_type:'nonprofit'})
await adminWrite('save_organization',org,{name:'Edited nonprofit',organization_type:'nonprofit',website_url:'https://example.test'})
assert.ok((await adminRecords('organizations')).some(item => item.id === org && item.name === 'Edited nonprofit'))
const behavioralHealth = (await adminRecords('categories')).find(item => item.slug === 'behavioral_health')
const behavioralUpdate = {name:'Behavioral Health Services',slug:behavioralHealth.slug}
assert.deepEqual(await adminWrite('save_category',behavioralHealth.id,behavioralUpdate), {id:behavioralHealth.id})
assert.deepEqual((await adminRecords('categories')).find(item => item.id === behavioralHealth.id),
  {id:behavioralHealth.id,...behavioralUpdate})
const { id: category } = await adminWrite('save_category',null,{name:'Transportation',slug:'transportation-assistance'})
await adminWrite('save_category',category,{name:'Transportation assistance',slug:'transportation-assistance'})
assert.ok((await adminRecords('categories')).some(item => item.id === category && item.name === 'Transportation assistance'))
const program = {
  name:'New program', organization_id:org, program_type:'service', delivery_mode:'online',
  category_ids:[category], service_areas:[{area_type:'local',state_code:'CA',city:'Oceanside'}],
  criteria:[{criterion_name:'Service',criterion_description:'Veterans',source_url:'https://example.test/rules'}],
}
const { id: programId } = await adminWrite('save_program',null,program)
const created = await adminRecords('programs',programId)
assert.equal(created.status,'draft')
assert.deepEqual(created.category_ids,[category])
assert.equal(created.service_areas[0].city,'Oceanside')
assert.equal(created.criteria[0].criterion_name,'Service')
await assert.rejects(adminWrite('save_program',programId,{...program,name:'Rolled back', category_ids:[999999]}),{code:'23503'})
assert.equal((await adminRecords('programs',programId)).name,'New program')
await adminWrite('save_program',programId,{...program,name:'Edited program'})
await assert.rejects(adminWrite('program_status',programId,{status:'published'}),{code:'22023'})
await adminWrite('program_status',programId,{status:'published',confirmation:'published'})
await login(veteran)
assert.equal((await query('select name from public.programs where id=$1',[programId]))[0].name,'Edited program')
await login(admin)
await adminWrite('program_status',programId,{status:'draft',confirmation:'draft'})
await login(veteran)
assert.deepEqual(await query('select name from public.programs where id=$1',[programId]),[])
await login(admin)
const reports = await adminRecords('reports')
assert.equal(reports.length,1)
assert.equal(reports[0].status,'pending')
assert.ok(!JSON.stringify(reports).includes(owner))
await adminWrite('resolve_report',reports[0].id,{})
assert.equal((await adminRecords('reports'))[0].status,'resolved')
const acct = (user_id, role, status) => ({user_id,role,status,confirmation:'change_account'})
await assert.rejects(adminWrite('account',null,acct(owner,'admin','active')),{code:'22023'})
await assert.rejects(adminWrite('account',null,acct(admin,'veteran','suspended')),{code:'P0002'})
await assert.rejects(adminWrite('account',null,acct(owner,'organization','active')),{code:'22023'})
await assert.rejects(adminWrite('account',null,{...acct(owner,'case_manager','active'),organization_id:1}),{code:'22023'})
await db.exec('reset role')
const providerA = '10000000-0000-4000-8000-000000000006'
const providerB = '10000000-0000-4000-8000-000000000007'
for (const [offset,id] of [providerA,providerB].entries()) {
  users.push(id)
  sessions.push('20000000-0000-4000-8000-00000000000' + (6 + offset))
  await query('insert into auth.users values ($1,$2,now())',[id,`provider${offset}@example.test`])
  await query('insert into auth.sessions values ($1,$2)', [sessions[5 + offset],id])
}
await login(admin)
await adminWrite('account',null,{...acct(providerA,'organization','active'),organization_id:1})
await adminWrite('account',null,{...acct(providerB,'organization','active'),organization_id:org})
await login(providerA)
await assert.rejects(adminRecords('programs'),{code:'42501'})
assert.ok((await provider('programs')).programs.every(listing => listing.id !== programId))
const draft = await provider('save_program',null,{name:'Provider draft',delivery_mode:'online',organization_id:org,status:'published'})
assert.equal((await provider('programs')).programs.find(listing => listing.id === draft.id).status,'draft')
await provider('save_program',draft.id,{name:'Updated provider draft',delivery_mode:'online'})
await assert.rejects(provider('save_program',programId,{name:'Cannot edit another organization',delivery_mode:'online'}),{code:'P0002'})
await assert.rejects(provider('program_status',draft.id,{status:'published'}),{code:'22023'})

await login(owner)
await query("update public.user_profiles set first_name='Before deletion' where id=$1",[owner])
await query('insert into public.saved_programs(user_id,program_id) values($1,1)',[owner])
await add()
await assert.rejects(orgShare(true,org),{code:'P0002'})
await login(providerA)
assert.deepEqual(await provider('referrals'),[])
await assert.rejects(orgShare(true,1),{code:'P0002'})
await login(owner)
assert.deepEqual(await orgShare(true,1),{shared:true})
assert.deepEqual(await orgShare(true,1),{shared:true})
await login(providerB)
assert.deepEqual(await provider('referrals'),[])
await login(providerA)
const internal = await provider('referrals')
assert.equal(internal.length,1)
assert.deepEqual(Object.keys(internal[0]).sort(),['id','program_name','shared_at','status'])
assert.deepEqual(await query('select * from public.organization_referral_shares'),[])
assert.deepEqual(await query(referrals),[])
await login(owner)
assert.deepEqual(await orgShare(false,null),{shared:false})
await login(providerA)
assert.deepEqual(await provider('referrals'),[])
await login(owner)
await orgShare(true,1)
await db.exec('reset role')
await query('update public.programs set organization_id=$1 where id=1',[org])
await query('update public.programs set organization_id=1 where id=1')
await login(providerA)
assert.deepEqual(await provider('referrals'),[])
await login(owner)
await orgShare(true,1)
await share(emails[1])
await share(emails[2])
await assert.rejects(consent(caregiver,'update'),{code:'P0002'})
await login(manager)
assert.equal((await query(recs)).length,1)
assert.deepEqual(await query('select * from public.needs_assessments where id=1'),[])
assert.deepEqual(await query('select * from public.assessment_needs where assessment_id=1'),[])
assert.deepEqual(await query(referrals),[])
await assert.rejects(progress(),{code:'P0002'})
await assert.rejects(consent(manager,'update'),{code:'P0002'})
await login(owner)
assert.equal((await consent(manager,'view')).find(item => item.recipient_id === manager).referral_access,'view')
await login(manager)
const view = await progress()
assert.equal(view.access,'view')
assert.equal(view.items.length,1)
assert.deepEqual(Object.keys(view.items[0]).sort(),['id','program_name','status','updated_at'])
await assert.rejects(progress(1,'applied'),{code:'42501'})
await login(owner)
await consent(manager,'update')
await login(manager)
assert.equal((await progress(1,'applied')).items[0].status,'applied')
await assert.rejects(progress(999,'planned'),{code:'P0002'})
await assert.rejects(progress(null,null,999),{code:'P0002'})
await login(caregiver)
assert.equal((await query(recs)).length,1)
await assert.rejects(progress(),{code:'P0002'})
await login(owner)
await share(null,manager)
await share(emails[2])
await login(manager)
await assert.rejects(progress(),{code:'P0002'})
await login(owner)
await consent(manager,'update')
await login(admin)
await adminWrite('account',null,acct(manager,'case_manager','suspended'))
await login(manager)
assert.deepEqual(await query(recs),[])
await assert.rejects(progress(),{code:'42501'})
await assert.rejects(report(1,'broken_link'),{code:'42501'})
await login(admin)
await adminWrite('account',null,acct(manager,'case_manager','active'))
await login(manager)
assert.deepEqual(await query(recs),[])
await assert.rejects(progress(),{code:'P0002'})
await login(admin)
await adminWrite('program_status',1,{status:'archived',confirmation:'archived'})
await db.exec('reset role')
assert.equal((await query(recs)).length,1)
assert.equal((await query(referrals)).length,1)
const audit = await query('select action,occurred_at from public.admin_audit_events')
assert.ok(audit.length >= 9)
assert.ok(!JSON.stringify(audit).includes('@'))
await query('insert into public.needs_assessments(user_id) values($1)',[veteran])
await query("insert into public.assessment_drafts values ($1,'30000000-0000-4000-8000-000000000001',1,'{1}','CA',null,false,false,2)",[owner])
await login(owner)
await assert.rejects(deletion('yes'),{code:'22023'})
assert.deepEqual(await deletion('DELETE MY DATA'),{deleted:true})
assert.deepEqual(await deletion('DELETE MY DATA'),{deleted:true})
await db.exec('reset role')
for (const table of ['assessment_needs','assessment_drafts','assessment_shares','recommendations','referrals','saved_programs',
                     'program_reports','organization_referral_shares']) {
  assert.deepEqual(await query('select * from public.' + table), [], table)
}
assert.deepEqual(await query('select user_id from public.needs_assessments'),[{user_id:veteran}])
assert.deepEqual(await query('select first_name,account_role,email from public.user_profiles where id=$1',[owner]),
  [{first_name:null,account_role:'veteran',email:emails[0]}])
assert.equal((await query('select id from auth.users where id=$1',[owner])).length,1)
assert.equal((await query('select id from public.programs where id=1')).length,1)
await query('delete from auth.sessions where user_id=$1',[admin])
await login(admin)
await assert.rejects(adminRecords('programs'),{code:'42501'})
await db.close()
console.log('Phase 5 PostgreSQL checks passed for roles, catalog rollback and archiving, reporting, consent, provider scope and deletion.')

