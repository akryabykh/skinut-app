const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const ts=require('typescript');const {PGlite}=require('@electric-sql/pglite');const root=path.resolve(__dirname,'..');const read=f=>fs.readFileSync(path.join(root,f),'utf8');
function load(file){const m={exports:{}};vm.runInNewContext(ts.transpileModule(read(file),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{module:m,exports:m.exports,require:n=>n.startsWith('@/')?load(n.slice(2)+'.ts'):require(n),Intl});return m.exports;}
const math=load('lib/split-calculator.ts'),rates=load('lib/rate-format.ts');
const people=['a','b','c','d'].map(id=>({id,name:id}));
const expense=(amount,payerId='a',participantIds=['a','b','c'])=>({id:'e',name:'Test',amount,payerId,participantIds});
test('editable FX keeps significant zeroes and roundtrips',()=>{for(const v of [1400,1000,100,0.00459,1e10])assert.ok(Math.abs(Number(rates.rateToDisplayForm(1/v))/v-1)<1e-12);assert.equal(rates.formatRate(1400),'1400');});
test('all cost and transfer views conserve minor units',()=>{for(const currency of ['RUB','JPY'])for(const amount of [1,500,0.01,999.99]){const e=[expense(amount)];const costs=math.calculatePersonalCosts(people,e,currency);const total=math.getTotalAmount(e,currency);assert.ok(Math.abs(costs.reduce((s,p)=>s+p.amount,0)-total)<1e-9);const balances=math.calculateBalances(people,e,currency);assert.ok(Math.abs(balances.reduce((s,p)=>s+p.amount,0))<1e-9);const transfers=math.calculateTransfers(people,e,currency);for(const b of balances){const after=b.amount+transfers.filter(t=>t.from===b.personId).reduce((s,t)=>s+t.amount,0)-transfers.filter(t=>t.to===b.personId).reduce((s,t)=>s+t.amount,0);assert.ok(Math.abs(after)<1e-9);}}});
test('weighted shares and zero-decimal settlements use the same allocation',()=>{const e={...expense(100,'a',['a','b']),shares:{a:1,b:3}};assert.equal(math.calculateTransfers(people,[e])[0].amount,75);const zero=math.calculateTransfers(people,[expense(1)],'JPY');assert.equal(zero.length,0);});
async function setup(){const db=new PGlite();await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to anon,authenticated,service_role;alter default privileges in schema public grant select,insert,update,delete on tables to authenticated;create schema realtime;create table realtime.test_events(payload jsonb,event text,topic text,private boolean);create function realtime.send(payload jsonb,event text,topic text,private boolean) returns void language sql as $$insert into realtime.test_events values(payload,event,topic,private)$$;`);await db.exec(read('supabase/schema.sql'));for(const f of fs.readdirSync(path.join(root,'supabase/migrations')).sort())await db.exec(read('supabase/migrations/'+f));return db;}
const owner='00000000-0000-0000-0000-000000000001',viewer='00000000-0000-0000-0000-000000000002',editor='00000000-0000-0000-0000-000000000003';
test('final schema protects links/owner and normalizes shared expenses',async t=>{const db=await setup();try{
 await db.query("insert into auth.users(id,email) values($1,'a@test.invalid'),($2,'v@test.invalid'),($3,'e@test.invalid')",[owner,viewer,editor]);await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);let id=(await db.query("select create_app_project('Test','RUB','USD') as id")).rows[0].id;await db.query("insert into project_members(project_id,user_id,role) values($1,$2,'viewer'),($1,$3,'editor')",[id,viewer,editor]);await db.query('update app_projects set edit_token=gen_random_uuid(),manual_rate=90 where id=$1',[id]);const token=(await db.query('select edit_token from app_projects where id=$1',[id])).rows[0].edit_token;
 await t.test('viewer cannot read write token, including SELECT *',async()=>{await db.query("select set_config('request.jwt.claim.sub',$1,false)",[viewer]);await db.exec('set role authenticated');await assert.rejects(db.query('select edit_token from app_projects where id=$1',[id]),/permission denied/);await assert.rejects(db.query('select * from app_projects where id=$1',[id]),/permission denied/);await assert.rejects(db.query('select * from get_project_links($1)',[id]),/Недостаточно прав/);const snapshot=(await db.query('select get_project_snapshot($1) as s',[id])).rows[0].s;assert.equal(snapshot.can_edit,false);assert.equal('edit_token' in snapshot,false);assert.ok(snapshot.live_token);await db.exec('reset role');});
 await t.test('editor cannot set owner or create owner membership',async()=>{await db.query("select set_config('request.jwt.claim.sub',$1,false)",[editor]);await db.exec('set role authenticated');await assert.rejects(db.query('update app_projects set owner_id=$2 where id=$1',[id,editor]),/permission denied/);assert.equal((await db.query("update project_members set role='owner' where project_id=$1 and user_id=$2 returning role",[id,editor])).rows.length,0);await db.exec('reset role');});
 await t.test('anonymous writes normalize currency and reject invalid links/amounts',async()=>{let version=(await db.query('select updated_at::text as v from app_projects where id=$1',[id])).rows[0].v;const payload={projectName:'Test',people:people.slice(0,2),expenses:[{...expense(10,'a',['a','b']),currency:'RUB',exchange_rate_used:90}]};await db.query("select set_config('request.jwt.claim.sub','',false)");await db.exec('set role anon');const saved=await db.query('select * from save_anon_project($1,$2::jsonb,$3::timestamptz)',[token,JSON.stringify(payload),version]);assert.equal(saved.rows.length,1);const snapshot=(await db.query('select get_project_snapshot(null,$1) as s',[token])).rows[0].s;assert.equal(snapshot.payload.expenses[0].exchange_rate_used,1);assert.equal(snapshot.members.length,0);version=snapshot.updated_at;payload.expenses[0].amount=-1;await assert.rejects(db.query('select * from save_anon_project($1,$2::jsonb,$3::timestamptz)',[token,JSON.stringify(payload),version]),/Некорректная сумма/);await db.exec('reset role');});
 await t.test('notifications contain no data and revoke old capability',async()=>{const previous=(await db.query('select live_token from app_projects where id=$1',[id])).rows[0].live_token;await db.query('update app_projects set edit_token=null where id=$1',[id]);const current=(await db.query('select live_token from app_projects where id=$1',[id])).rows[0].live_token;assert.notEqual(current,previous);assert.equal((await db.query('select get_project_snapshot(null,$1) as s',[token])).rows[0].s,null);const events=(await db.query('select * from realtime.test_events')).rows;assert.ok(events.some(e=>e.topic==='project:'+previous));assert.ok(events.every(e=>JSON.stringify(e.payload)==='{}'&&e.private===false));});
 await t.test('pin is personal and project index is authorization-scoped',async()=>{await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);await db.exec('set role authenticated');await db.query('select set_project_pin($1,true)',[id]);assert.equal((await db.query('select get_project_index() as items')).rows[0].items[0].pinned,true);await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[viewer]);await db.exec('set role authenticated');assert.equal((await db.query('select get_project_index() as items')).rows[0].items[0].pinned,false);await db.exec('reset role');});
 await t.test('conflicting draft can be copied anonymously and into an account',async()=>{
 const payload={projectName:'Draft',people:people.slice(0,2),expenses:[expense(500,'a',['a','b'])]};
 await db.query("select set_config('request.jwt.claim.sub','',false)");await db.exec('set role anon');
 const guest=(await db.query("select create_project_copy('Draft',$1::jsonb,'RUB',null,null) as copy",[JSON.stringify(payload)])).rows[0].copy;
 assert.ok(guest.token);const snap=(await db.query('select get_project_snapshot(null,$1) as s',[guest.token])).rows[0].s;assert.equal(snap.payload.expenses[0].amount,500);assert.equal(snap.can_edit,true);assert.ok(snap.expires_at);await db.exec('reset role');
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);await db.exec('set role authenticated');
 const owned=(await db.query("select create_project_copy('Draft',$1::jsonb,'RUB',null,null) as copy",[JSON.stringify(payload)])).rows[0].copy;
 assert.equal(owned.token,null);assert.equal((await db.query('select get_project_snapshot($1) as s',[owned.id])).rows[0].s.role,'owner');await db.exec('reset role');
 });
 }finally{await db.close();}});

test('auth return accepts project context and rejects external redirects',()=>{
 const {safeNextPath}=load('lib/auth-return.ts');
 const target='/p/00000000-0000-0000-0000-000000000001';
 assert.equal(safeNextPath(target),target);
 for(const unsafe of ['https://evil.invalid','//evil.invalid','/\\evil.invalid','/%2f%2fevil.invalid','/p/invalid','/app?project=x']) assert.equal(safeNextPath(unsafe),'/app/projects');
});
test('featured project honors pin and skips archived projects by default',()=>{
 const {selectFeaturedProject}=load('lib/project-data.ts');
 const archived={id:'old',status:'archived'},active={id:'current',status:'active'};
 assert.equal(selectFeaturedProject([archived,active]).id,'current');
 assert.equal(selectFeaturedProject([{...archived,pinned:true},active]).id,'old');
 assert.equal(selectFeaturedProject([archived]),null);
});
test('realtime coalesces events, refreshes on subscription and cleans up',async()=>{
 const mod={exports:{}};vm.runInNewContext(ts.transpileModule(read('lib/project-realtime.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{module:mod,exports:mod.exports,setTimeout,clearTimeout});
 let event,statusCallback,removed=0,refreshes=0;const statuses=[];
 const channel={on(_type,_filter,fn){event=fn;return this;},subscribe(fn){statusCallback=fn;return this;}};
 const client={channel(topic){assert.equal(topic,'project:opaque');return channel;},removeChannel:async()=>{removed++;}};
 const stop=mod.exports.subscribeToProject(client,'opaque',()=>refreshes++,s=>statuses.push(s));
 statusCallback('SUBSCRIBED');event();event();await new Promise(r=>setTimeout(r,100));assert.equal(refreshes,1);
 statusCallback('CHANNEL_ERROR');statusCallback('SUBSCRIBED');await new Promise(r=>setTimeout(r,100));assert.equal(refreshes,2);
 event();stop();await new Promise(r=>setTimeout(r,100));assert.equal(refreshes,2);assert.equal(removed,1);assert.deepEqual(statuses,['connecting','live','error','live']);
});
test('permission downgrade disables writes without blocking read versions',async()=>{
 const {ProjectSaveQueue}=load('lib/project-save-queue.ts');let writes=0;
 const queue=new ProjectSaveQueue('v1',async()=>{writes++;return {ok:true,updatedAt:'v2'};},()=>{});
 queue.setWritable(false);queue.enqueue({});assert.equal(writes,0);assert.equal(queue.acceptVersion('v3'),true);
 queue.setWritable(true);queue.enqueue({});await new Promise(r=>setTimeout(r,0));assert.equal(writes,1);
});
