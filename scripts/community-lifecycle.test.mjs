import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import express from 'express';
import sharp from 'sharp';
import { community } from '../server/community.ts';

async function fixture(t) {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,display_name,status);
    INSERT INTO users VALUES(1,'甲','active'),(2,'乙','active'),(3,'丙','active');
    CREATE TABLE auth_identities(user_id,provider,provider_subject);
    INSERT INTO auth_identities SELECT id,'phone','test' FROM users;
    CREATE TABLE posts(id INTEGER PRIMARY KEY,content_type,status,published_at,source_name,title,summary,cover_image_url,body,
      external_url,featured_event_id,city_zh,tags_json,slug);
    CREATE TABLE bands(id INTEGER PRIMARY KEY,name,name_zh,city_zh);
    CREATE TABLE venues(id INTEGER PRIMARY KEY,name,name_zh,city_zh);
    INSERT INTO venues VALUES(7,'Live','剧场','上海');
    CREATE TABLE featured_events(id INTEGER PRIMARY KEY,title,date_str,stops,status);
    CREATE TABLE releases(id INTEGER PRIMARY KEY,title,slug,status,band_id);
    CREATE TABLE accounts(id,display_name,status,account_type,username);
    CREATE TABLE user_saved_posts(user_id,post_id);
    CREATE TABLE identity_requests(user_id,kind,target,state);
    CREATE TABLE identity_directory(kind,id,name,city);
    INSERT INTO identity_directory VALUES('label',1,'测试厂牌','');
    INSERT INTO identity_requests VALUES(1,'label',1,'approved'),(2,'label',1,'approved');
  `);
  const dir = mkdtempSync(join(tmpdir(),'community-lifecycle-'));
  const app = express();
  app.use(express.json({limit:'2mb'}));
  const auth = (req,res,next) => {
    req.appUser={userId:Number(req.get('user'))||0};
    req.user={username:'test'};
    next();
  };
  const options={delay:0,risk:'none'};
  const old = process.env.PUBLIC_SITE_ORIGIN;
  const root = process.env.COMMUNITY_MEDIA_DIR;
  process.env.PUBLIC_SITE_ORIGIN='https://example.test';
  process.env.COMMUNITY_MEDIA_DIR=dir;
  const cleanup = community(app,db,{optional:auth,login:auth,admin:[auth],limit:auth},join(dir,'uploads'),x=>x,
    async () => {
      if(options.delay) await new Promise(resolve=>setTimeout(resolve,options.delay));
      return {risk:options.risk,label:'',requestId:randomUUID()};
    });
  if (old===undefined) delete process.env.PUBLIC_SITE_ORIGIN; else process.env.PUBLIC_SITE_ORIGIN=old;
  if (root===undefined) delete process.env.COMMUNITY_MEDIA_DIR; else process.env.COMMUNITY_MEDIA_DIR=root;
  db.exec("INSERT INTO listener_affiliations VALUES(1,'label',1),(2,'label',1)");
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.close(); db.close(); rmSync(dir,{recursive:true,force:true})});
  const base='http://127.0.0.1:'+server.address().port;
  async function call(user,path,body,status=200) {
    const res=await fetch(base+'/api/'+path,{
      method:body?'POST':'GET',headers:{user:String(user),'content-type':'application/json'},
      body:body?JSON.stringify(body):undefined
    });
    const raw=await res.text();
    assert.equal(res.status,status,path+' '+raw);
    return JSON.parse(raw);
  }
  const publish=(u,body={},status)=>call(u,'community/publish',{nonce:randomUUID(),text:'动态',...body},status);
  const act=(u,kind,target,enabled=true,status)=>call(u,'community/action',{kind,target,enabled},status);
  const list=async(u,kind,value=0,query='')=>(await call(u,'community/list/'+kind+'/'+value+'/0'+query)).items;
  return {publish,act,list,call,db,options,cleanup,base,dir};
}

test('one immutable nonce, explicit conflicts even after deletion, private receipts',async t=>{
  const {publish,act,call}=await fixture(t);
  const nonce=randomUUID();
  const first=await publish(1,{nonce,venue:7});
  assert.deepEqual(await publish(1,{nonce,venue:7}),first);
  assert.equal((await publish(1,{nonce,venue:7,text:'改稿'},409)).code,'nonce_conflict');
  await publish(1,{nonce},409);
  const receipt='community/submission/'+nonce;
  assert.deepEqual(await call(1,receipt,{nonce,venue:7,text:'动态'}),first);
  assert.equal((await call(1,receipt,{nonce,text:'动态'},409)).previous,'动态');
  await call(2,receipt,{nonce,text:'动态'},404);
  await call(2,receipt,null,404);
  assert.equal((await call(1,'community/submission/'+nonce)).text,'动态');
  await act(1,'delete',first.id);
  assert.equal((await publish(1,{nonce,venue:7},409)).state,'removed');
});

test('organization handover transfers deletion and inbox, not just public attribution',async t=>{
  const {publish,act,list,call,db}=await fixture(t);
  const nonce=randomUUID();
  const post=await publish(1,{nonce,identity:{kind:'label',id:1}});
  await act(3,'like',post.id);
  db.exec("DELETE FROM listener_affiliations WHERE user_id=1");
  await call(1,"community/submission/"+nonce,null,403);
  await publish(1,{nonce,identity:{kind:"label",id:1}},403);
  await publish(3,{parent:post.id});
  assert.equal((await call(1,'community/inbox')).items.length,0);
  assert.deepEqual((await call(2,'community/inbox')).items.map(i=>i.kind),['reply','like','public']);
  assert.equal((await list(1,'item',post.id))[0].ownSignature,false);
  assert.equal((await list(2,'item',post.id))[0].ownSignature,true);
  await act(1,'delete',post.id,true,403);
  db.exec("UPDATE users SET status='deleted' WHERE id=1");
  assert.equal((await list(2,'item',post.id))[0].author,'测试厂牌');
  await act(2,'delete',post.id);
  assert.equal((await list(2,'item',post.id)).length,0);
});

test('queued scans, focused replies, targeted read receipts and approval rechecks',async t=>{
  const {publish,act,list,call,options}=await fixture(t);
  const {id}=await publish(1);
  options.delay=55;
  const replies=await Promise.all(Array.from({length:5},()=>publish(2,{parent:id})));
  assert.ok(replies.every(r=>r.state==='public'));
  const inbox=(await call(1,'community/inbox')).items;
  const notice=inbox.filter(n=>n.kind==='reply').at(-1);
  assert.equal(notice.item,id);
  assert.equal((await list(1,'comments',id,'?focus='+notice.replyId))[0].id,notice.replyId);
  await call(1,'community/read',{id:notice.id});
  assert.equal((await call(1,'community/inbox')).items.filter(n=>n.seen).length,1);
  const delayed=await publish(2,{parent:id,text:'https://example.test'});
  const pending=(await call(1,'moderation')).pending[0];
  assert.match(pending.parentPreview,/甲/);
  await act(2,'like',id);
  await act(3,'like',id);
  await act(1,'block',2);
  await call(1,'moderation',{kind:'allow',id:delayed.id},409);
  assert.equal((await list(1,'item',id))[0].likes,1);
  assert.equal((await call(1,'community/people/likes/'+id)).items.length,1);
  assert.equal((await list(1,'item',replies[0].id)).length,0);
});

test('quotes survive cancelling plain repost, venue links retain their own identity',async t=>{
  const {publish,act,list,call}=await fixture(t);
  const {id}=await publish(1);
  const q=await publish(2,{quote:id,venue:7});
  assert.equal((await act(2,'repost',id)).count,2);
  assert.equal((await act(2,'repost',id,false)).count,1);
  const shares=await list(3,'shares',2);
  assert.equal(shares[0].id,q.id);
  assert.equal(shares[0].venueName,'剧场');
  assert.equal((await call(3,'community/links?kind=venue&q=上海')).items[0].id,7);
});

test('returned photos are owner-only and expire together with their thumbnails',async t=>{
  const {publish,list,call,options,base,dir,db,cleanup}=await fixture(t);
  options.risk='high';
  const image=(await sharp({create:{width:16,height:16,channels:3,background:'blue'}}).jpeg().toBuffer()).toString('base64');
  await publish(1,{images:[{image}]});
  const [item]=await list(1,'mine');
  assert.ok(item.mediaExpiresAt);
  const get=async user=>(await fetch(base+item.images[0],{headers:{user:String(user)}})).status;
  assert.equal(await get(1),200);
  assert.equal(await get(2),404);
  assert.equal(await get(0),404);
  cleanup();
  assert.equal(readdirSync(dir).length,2);
  db.exec("UPDATE returned_media SET expires=datetime('now','-1 hour')");
  cleanup();
  assert.equal(readdirSync(dir).length,0);
  const [expired]=await list(1,'mine');
  assert.equal(expired.state,'returned');
  assert.ok(expired.mediaExpiresAt);
  assert.deepEqual(expired.images,[]);
  cleanup();
  assert.equal(db.prepare('SELECT count(*) n FROM community_media_cleanup').get().n,0);
  await call(1,'community/action',{kind:'delete',target:expired.id,enabled:true});
  assert.equal(db.prepare('SELECT count(*) n FROM returned_media').get().n,0);
});

test('studio sees the current publication and archived state after editorial changes',async t=>{
  const {db,call}=await fixture(t);
  db.exec(`INSERT INTO writers VALUES(1);
    INSERT INTO posts(id,title,body,status,content_type) VALUES(1,'编辑版','新正文','published','article');
    INSERT INTO manuscripts(user_id,payload,state,post_id) VALUES(1,'{"title":"旧稿"}','published',1)`);
  assert.equal((await call(1,'studio/posts/1')).post.body,'新正文');
  db.exec("UPDATE posts SET status='archived'");
  const [row]=(await call(1,'studio/posts')).posts;
  assert.equal(row.title,'编辑版');
  assert.equal(row.state,'archived');
});

test('private attendance is validated per tour stop, ordered by date and keeps legacy records',async t=>{
  const {call,db}=await fixture(t);
  const insert=db.prepare('INSERT INTO featured_events VALUES(?,?,NULL,?,?)');
  const earlier={id:'a',start_at:'2020-01-01',label:'上海'};
  const later={id:'b',start_at:'2021-12-25',label:'广州'};
  const future={id:'c',start_at:'2099-12-25',label:'杭州'};
  insert.run(9,'跨年',JSON.stringify([earlier,later,future]),'upcoming');
  insert.run(3,'取消',JSON.stringify([earlier]),'cancelled');
  insert.run(2,'上周',JSON.stringify([later]),'ended');
  db.exec('INSERT INTO listener_shows VALUES(1,9),(1,2)');
  const route='community/attended';
  const mark=(id,stop,state='seen',enabled=true,status=200)=>call(1,route,{id,stop,state,enabled},status);
  const list=async()=> (await call(1,route)).marks;
  assert.equal((await list()).length,2);
  assert.equal((await call(1,route+'?event=9')).options.length,4);
  await mark(9,'c','seen',true,409);
  await mark(3,'a','seen',true,409);
  await mark(9,undefined,'seen',true,409);
  await mark(2,'a','seen',false);
  assert.equal((await list()).length,2);
  await mark(2,'b','seen',false);
  await mark(9,'a');
  await mark(9,'b');
  await mark(9,'c','want');
  assert.deepEqual((await list()).map(m=>m.stop),['c','b','a']);
  assert.equal((await call(1,route)).items.length,1);
  assert.equal((await call(2,route)).marks.length,0);
  await mark(9,'a','seen',false);
  assert.deepEqual((await list()).map(m=>m.stop),['c','b']);
});

test('web lost-response recovery verifies the exact draft and preserves a conflict without republishing',async t=>{
  const {publish:send}=await import('../src/pages/CommunityActions.tsx');
  const {base,list}=await fixture(t);
  const transport=globalThis.fetch;
  t.mock.method(globalThis,'fetch', async (path, options={}) => {
    if (!String(path).startsWith('/api/')) return transport(path,options);
    const result=await transport(base+path,{...options,headers:{...options.headers,user:"1"}});
    if (path==='/api/community/publish') {
      await result.arrayBuffer();
      throw new TypeError('Disconnected before response');
    }
    return result;
  });
  const original={nonce:randomUUID(),text:'同一篇正文',venue:7};
  const receipt=await send('test',original,()=>{});
  assert.equal(receipt.state,'public');
  let conflict;
  await assert.rejects(send('test',{...original,venue:undefined},(locked,previous)=>{
    if(locked) conflict=previous;
  }),/其他版本/);
  assert.match(conflict,/同一篇正文/);
  assert.equal((await list(1,'latest')).length,1);
});

test('direct replies resolve to the parent and the original thread remains mandatory',async t=>{
  const {publish,list,act}=await fixture(t);
  const root=await publish(1);
  const reply=await publish(2,{parent:root.id});
  assert.equal((await list(3,'item',reply.id))[0].parent,root.id);
  assert.equal((await list(3,'comments',root.id,'?focus='+reply.id))[0].id,reply.id);
  await act(1,'delete',root.id);
  assert.equal((await list(3,'item',reply.id)).length,0);
});

test('a pending withdrawal must not silently delete a post approved in the meantime',async t=>{
  const {publish,list,call}=await fixture(t);
  const pending=await publish(1,{text:'https://example.test'});
  assert.equal(pending.state,'pending');
  await call(1,'moderation',{kind:'allow',id:pending.id});
  const withdraw={kind:'delete',target:pending.id,enabled:true,expectedState:'pending'};
  await call(1,'community/action',withdraw,409);
  await call(2,'community/action',withdraw,403);
  assert.equal((await list(2,'item',pending.id)).length,1);
  await call(1,'community/action',{...withdraw,expectedState:'public'});
  assert.equal((await list(2,'item',pending.id)).length,0);
});
