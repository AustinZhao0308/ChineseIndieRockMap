import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { communityBodyLimit } from '../src/lib/communityImages.ts';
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
    CREATE TABLE accounts(id,display_name,status,account_type,username,logo_url);
    INSERT INTO accounts VALUES(1,'测试厂牌','active','label','testlabel','/uploads/label.png');
    CREATE TABLE user_saved_posts(user_id,post_id);
    CREATE TABLE identity_requests(user_id,kind,target,state);
    CREATE TABLE identity_directory(kind,id,name,city);
    INSERT INTO identity_directory VALUES('label',1,'测试厂牌','');
    INSERT INTO identity_requests VALUES(1,'label',1,'approved'),(2,'label',1,'approved');
  `);
  const dir = mkdtempSync(join(tmpdir(),'community-lifecycle-'));
  const app = express();
  app.use(express.json({limit:communityBodyLimit}));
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
  const signed = (await list(2,'item',post.id))[0];
  assert.equal(signed.author,'测试厂牌');
  assert.equal(signed.avatarUrl,'/uploads/label.png');
  assert.equal(signed.labelUsername,'testlabel');
  assert.equal(signed.userId,null);
  assert.equal((await list(2,'orglabel',1))[0].id,post.id);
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

test('web drafts reopen older one-photo replies and preserve the exact new multi-photo draft between edits',async t=>{
  const { readDraft, writeDraft, writeDraftText }=await import('../src/pages/CommunityActions.tsx');
  const key='cb-compose:3:7:reply',nonce=randomUUID();
  const saved=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  const data=new Map([[key,JSON.stringify({nonce,image:'original',text:'旧稿'})]]);
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
    getItem:k=>data.get(k) ?? null, setItem:(k,v)=>data.set(k,v), removeItem:k=>data.delete(k)
  }});
  t.after(()=>{if(saved)Object.defineProperty(globalThis,'sessionStorage',saved);else delete globalThis.sessionStorage});
  assert.deepEqual(readDraft(key).images,['original']);
  const images=Array.from({length:9},(_,i)=>'photo'+i);
  assert.ok(writeDraft(key,{nonce,text:'第一次',images}));
  const before=data.get(key);
  assert.ok(writeDraftText(key,'第二次',nonce,true));
  assert.equal(data.get(key),before);
  const draft=readDraft(key);
  assert.deepEqual(draft,{nonce,text:'第二次',images});
  const mentions=[{start:0,id:2,kind:'user',name:'乙'}];
  assert.ok(writeDraftText(key,'@乙',nonce,true,mentions));
  assert.deepEqual(readDraft(key),{nonce,text:'@乙',images,mentions});
  assert.ok(writeDraft(key,{...draft,uncertain:true}));
  assert.equal(data.size,1);
  assert.deepEqual(readDraft(key),{...draft,uncertain:true});
  assert.ok(writeDraft(key));
  assert.equal(data.size,0);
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

test('only current thread managers can replace or remove the one public pin',async t=>{
  const {publish,list,act,db}=await fixture(t);
  const {id}=await publish(1,{identity:{kind:'label',id:1}});
  const a=await publish(3,{parent:id});
  const b=await publish(2,{parent:id});
  const pending=await publish(3,{parent:id,text:'https://example.test'});
  const canPin=async u=>(await list(u,'item',id))[0].canPin;
  const pins=async ()=>(await list(0,'comments',id,'?sort=relevant')).filter(r=>r.pinned).map(r=>r.id);
  assert.equal(await canPin(0),false);
  assert.equal(await canPin(1),true);
  assert.equal(await canPin(2),true);
  assert.equal(await canPin(3),false);
  await act(1,'pin',id,true,400);
  await act(1,'pin',pending.id,true,404);
  await act(0,'pin',a.id,true,403);
  await act(3,'pin',a.id,true,403);
  await act(1,'pin',a.id);
  assert.deepEqual(await pins(),[a.id]);
  db.exec("DELETE FROM listener_affiliations WHERE user_id=1");
  assert.equal(await canPin(1),false);
  await act(1,'pin',a.id,false,403);
  await act(2,'pin',b.id);
  await act(2,'pin',a.id,false);
  assert.deepEqual(await pins(),[b.id]);
  await act(2,'pin',b.id,false);
  assert.deepEqual(await pins(),[]);
  await act(2,'pin',a.id);
  await act(3,'delete',a.id);
  assert.deepEqual(await pins(),[]);
});

test('relevance uses visible likes and direct replies, chronological views and focus retain their order',async t=>{
  const {publish,act,list,call}=await fixture(t);
  const {id}=await publish(1);
  const a=await publish(2,{parent:id});
  const b=await publish(1,{parent:id});
  const c=await publish(3,{parent:id,replyTo:a.id});
  const d=await publish(3,{parent:id,replyTo:c.id});
  await publish(2,{parent:id,replyTo:a.id,text:'https://example.test'});
  await act(3,'like',a.id);
  await act(2,'pin',b.id,true,403);
  await act(1,'pin',b.id);
  const read=(suffix='',u=0)=>list(u,'comments',id,suffix);
  const relevant=await read('?sort=relevant');
  assert.deepEqual(relevant.map(r=>r.id),[b.id,a.id,c.id,d.id]);
  assert.deepEqual(relevant.map(r=>r.directReplies),[0,1,1,0]);
  assert.deepEqual((await read()).map(r=>r.id),[d.id,c.id,b.id,a.id]);
  assert.deepEqual(await read('?sort=latest'),await read());
  assert.deepEqual((await read('?sort=oldest')).map(r=>r.id),[a.id,b.id,c.id,d.id]);
  assert.deepEqual((await read('?sort=relevant&focus='+c.id)).map(r=>r.id),[c.id,b.id,a.id]);
  await call(0,'community/list/comments/'+id+'/0?sort=unknown',null,400);
  await act(1,'block',3);
  const filtered=await read('?sort=relevant',1);
  assert.deepEqual(filtered.map(r=>r.id),[b.id,a.id]);
  assert.deepEqual([filtered[1].likes,filtered[1].directReplies],[0,0]);
  await act(1,'pin',c.id,true,404);
  await act(2,'block',1);
  await act(1,'pin',a.id,true,404);
});

test('all reply orders paginate across score ties without repeating the pin or depending on the cursor row',async t=>{
  const {publish,db,act,call}=await fixture(t);
  const {id}=await publish(1);
  const insert=db.prepare("INSERT INTO conversations(user_id,parent,text) VALUES(2,?,'回复')");
  const ids=Array.from({length:67},()=>insert.run(id).lastInsertRowid);
  const like=db.prepare("INSERT INTO community_actions VALUES(3,'like',?)");
  for (const item of ids.slice(0,35)) like.run(item);
  const pin=ids[40];
  await act(1,'pin',pin);
  const page=(sort,cursor=0)=>call(1,'community/list/comments/'+id+'/'+cursor+'?sort='+sort);
  for(const sort of ['latest','oldest','relevant']) {
    const first=await page(sort);
    assert.equal(first.items.length,30);
    assert.ok(Number.isSafeInteger(first.next) && first.next>0);
    if(sort==='relevant') {
      assert.ok(first.next>2**32);
      await act(2,'delete',first.items.at(-1).id);
    }
    const second=await page(sort,first.next);
    const last=await page(sort,second.next);
    assert.equal(last.next,null);
    const result=[...first.items,...second.items,...last.items].map(r=>r.id);
    const expected=sort==='relevant'
      ? [pin,...ids.slice(0,35).reverse(),...ids.slice(35).reverse().filter(i=>i!==pin)]
      : sort==='oldest' ? ids : [...ids].reverse();
    assert.deepEqual(result,expected);
  }
});

test('nine-image posts, replies and receipt retries accept the same large payload and review every photo',async t=>{
  const {publish,act,list,call,db,cleanup,dir}=await fixture(t);
  const photos=()=>Promise.all(Array.from({length:9},async()=>({
    image:(await sharp(randomBytes(600*600*3),{raw:{width:600,height:600,channels:3}})
      .jpeg({quality:80}).toBuffer()).toString('base64')
  })));
  const images=await photos();
  assert.ok(JSON.stringify(images).length > 2*1024*1024);
  await publish(1,{images:[...images,images[0]]},400);
  const post={nonce:randomUUID(),text:'演出回顾',images};
  const created=await publish(1,post);
  assert.equal(created.state,'public');
  const draft={nonce:randomUUID(),text:'回复配图',images:await photos(),parent:created.id};
  const reply=await publish(2,draft);
  assert.equal(reply.state,'public');
  assert.deepEqual(await call(1,'community/submission/'+post.nonce,post),created);
  assert.deepEqual(await call(2,'community/submission/'+draft.nonce,draft),reply);
  await call(2,'community/submission/'+draft.nonce,{...draft,images:[...draft.images].reverse()},409);
  assert.equal((await list(3,'item',created.id))[0].images.length,9);
  assert.equal((await list(3,'comments',created.id))[0].images.length,9);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM safety_usage WHERE kind='image'").get().n,18);
  assert.equal(readdirSync(dir).length,36);
  await act(1,'delete',created.id);
  cleanup();
  assert.deepEqual(readdirSync(dir),[]);
});

test('reply photos keep their text, visibility, maximum count and parent cleanup rules',async t=>{
  const {publish,act,list,base,dir,db,options,cleanup}=await fixture(t);
  const {id}=await publish(1);
  const image=(await sharp({create:{width:48,height:48,channels:3,background:'green'}}).jpeg().toBuffer()).toString('base64');
  const post={parent:id,images:[{image}],nonce:randomUUID()};
  await publish(2,{...post,text:' '},400);
  await publish(2,{...post,images:Array(10).fill({image})},400);
  await publish(2,{...post,images:[{image:'invalid'}]},422);
  await publish(2,{...post,topic:'非法关联'},400);
  const reply=await publish(2,post);
  assert.equal(reply.state,'public');
  assert.deepEqual(await publish(2,post),reply);
  await publish(2,{...post,images:[]},409);
  const [row]=await list(3,'comments',id);
  assert.equal(row.images.length,1);
  const media=async (user,thumb=false)=>{
    const url=thumb ? row.images[0].replace('.jpg','-thumb.jpg') : row.images[0];
    return (await fetch(base+url,{headers:{user:String(user)}})).status;
  };
  assert.equal(await media(0),200);
  assert.equal(await media(3,true),200);
  await act(3,'block',2);
  assert.equal(await media(3),404);
  await act(3,'block',2,false);
  await act(1,'block',3);
  assert.equal(await media(3,true),404);
  assert.equal(await media(0),200);
  assert.equal(readdirSync(dir).length,2);
  const other=await publish(1);
  const otherReply=await publish(2,{parent:other.id,images:[{image}]});
  const pending=await publish(2,{parent:id,text:'https://example.test',images:[{image}]});
  assert.equal(pending.state,'pending');
  options.risk='high';
  const returned=await publish(2,{parent:id,images:[{image}]});
  assert.equal(returned.state,'returned');
  const names=id=>db.prepare('SELECT name FROM community_media WHERE item=?').all(id).map(m=>m.name);
  const keep=[otherReply,pending,returned].flatMap(item=>names(item.id)).sort();
  assert.equal(keep.length,6);
  await act(1,'delete',id);
  cleanup();
  assert.equal(await media(0),404);
  assert.deepEqual(names(reply.id),[]);
  assert.deepEqual(readdirSync(dir).sort(),keep);
  assert.equal((await list(0,'comments',other.id))[0].images.length,1);
});

test('restorable article archives hide public reply media without erasing it',async t=>{
  const {db,publish,list,cleanup,base,dir}=await fixture(t);
  db.exec("INSERT INTO posts(id,content_type,status,title) VALUES(1,'article','published','文章')");
  const [{id}]=await list(0,'article',1);
  const image=(await sharp({create:{width:16,height:16,channels:3,background:'cyan'}}).jpeg().toBuffer()).toString('base64');
  await publish(2,{parent:id,images:[{image}]});
  const [reply]=await list(0,'comments',id);
  const media=async()=> (await fetch(base+reply.images[0])).status;
  assert.equal(await media(),200);
  db.exec("UPDATE posts SET status='archived'; UPDATE conversations SET state='removed' WHERE article=1");
  cleanup();
  assert.equal(await media(),404);
  assert.equal(readdirSync(dir).length,2);
  db.exec("UPDATE conversations SET state='public' WHERE article=1; UPDATE posts SET status='published'");
  assert.equal(await media(),200);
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

test('inline mentions use UTF-16 offsets, validate targets and deliver once',async t=>{
  const {publish,call,list,db,act}=await fixture(t);
  db.exec("ALTER TABLE bands ADD COLUMN image_url; ALTER TABLE venues ADD COLUMN image_url; INSERT INTO bands VALUES(7,'Rock','','上海','/uploads/b.png'); INSERT INTO identity_directory VALUES('band',7,'Rock','上海'),('venue',7,'剧场','上海')");
  const text='🎸@乙和@Rock 在@剧场 @测试厂牌 @乙';
  const mentions=['user','band','venue','label','user'].map((kind,i)=>({kind,id:[2,7,7,1,2][i],start:[...text.matchAll(/@/g)][i].index,name:['乙','Rock','剧场','测试厂牌','乙'][i]}));
  for(const m of mentions) assert.ok((await call(1,'community/mentions?kind='+m.kind)).items.some(x=>x.name===m.name));
  const {id}=await publish(1,{text,mentions});
  assert.deepEqual((await list(1,'item',id))[0].mentions,mentions.map(m=>({...m,username:m.kind==='label'?'testlabel':null})));
  const users=await call(1,'community/mentions?kind=user');
  assert.equal(users.items.find(u=>u.id===2).roles,'厂牌');
  db.exec("INSERT INTO hidden_affiliations VALUES(2,'label',1)");
  assert.equal((await call(1,'community/mentions?kind=user')).items.find(u=>u.id===2).roles,null);
  assert.equal(db.prepare("SELECT count(*) n FROM inbox WHERE recipient=2 AND item=? AND kind='mention'").get(id).n,1);
  const pending=await publish(1,{text:text+' https://example.test',mentions,parent:id});
  assert.equal(pending.state,'pending');
  const delivered=()=>db.prepare("SELECT count(*) n FROM inbox WHERE recipient=2 AND item=? AND kind='mention'").get(pending.id).n;
  assert.equal(delivered(),0);
  await call(1,'moderation',{kind:'allow',id:pending.id});
  assert.equal(delivered(),1);
  await publish(1,{text,mentions:[...mentions,mentions[0]]},400);
  await publish(1,{text,mentions:[{...mentions[0],id:3}]},400);
  await act(3,'block',2);
  assert.equal((await list(3,'item',id))[0].mentions.length,3);
  await publish(3,{text,mentions},400);
});

test('web restores a broken reply draft and posts it exactly once without randomUUID',async t=>{
  const {readDraft}=await import('../src/pages/CommunityActions.tsx');
  const {publish,list}=await fixture(t);
  const root=await publish(1);
  const comment=await publish(2,{parent:root.id,text:'厉害呀。'});
  const key='cb-compose:3:'+comment.id+':reply';
  const data=new Map([[key,JSON.stringify({nonce:'',text:'哈哈哈哈',images:[],mentions:[]})]]);
  const storage=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
    getItem:k=>data.get(k) ?? null, setItem:(k,v)=>data.set(k,v), removeItem:k=>data.delete(k)
  }});
  t.after(()=>{if(storage)Object.defineProperty(globalThis,'sessionStorage',storage);else delete globalThis.sessionStorage});
  t.mock.method(crypto,'randomUUID',()=>{throw Error('unavailable')});
  const draft=readDraft(key);
  assert.equal(draft.text,'哈哈哈哈');
  assert.equal(readDraft(key).nonce,draft.nonce);
  assert.notEqual(readDraft('fresh').nonce,draft.nonce);
  const payload={...draft,parent:root.id,replyTo:comment.id};
  assert.match((await publish(3,{...payload,nonce:''},400)).error,/提交编号/);
  assert.match((await publish(3,{...payload,text:' '},400)).error,/回复内容/);
  const result=await publish(3,payload);
  assert.equal(result.state,'public');
  assert.equal((await publish(3,payload)).id,result.id);
  assert.equal((await list(1,'comments',root.id)).filter(r=>r.text==='哈哈哈哈' && r.replyTo===comment.id).length,1);
});

test('inbox categories apply before paging, read receipts and unread badges agree',async t=>{
  const {publish,act,call}=await fixture(t);
  const root=await publish(1);
  await act(2,'follow',1);
  await publish(3,{parent:root.id});
  await act(3,'like',root.id);
  const unread=()=>call(1,'community/unread');
  const first=await unread();
  assert.deepEqual(first.counts,{follow:1,reply:1,social:1,system:1});
  const follow=(await call(1,'community/inbox?category=follow')).items;
  assert.deepEqual(follow.map(n=>n.id),[first.lastFollow]);
  await call(1,'community/read',{category:'reply',through:999});
  assert.deepEqual((await unread()).counts,{follow:1,social:1,system:1});
  await call(1,'community/read',{category:'bad',through:999},400);
  await act(1,'block',2);
  assert.deepEqual((await unread()).counts,{social:1,system:1});
  await call(1,'community/read',{through:999});
  assert.deepEqual((await unread()).counts,{});
});

test('threaded replies preserve descendants, pagination, focus and blocked-parent visibility',async t=>{
  const {publish,act,call}=await fixture(t);
  const {id:parent}=await publish(1);
  const root=await publish(2,{parent});
  const a=await publish(3,{parent,replyTo:root.id});
  const b=await publish(1,{parent,replyTo:a.id});
  const thread=(suffix='',cursor=0)=>call(1,'community/list/comments/'+parent+'/'+cursor+'?threaded=1'+suffix);
  const roots=await thread('&sort=relevant');
  assert.deepEqual(roots.items.map(i=>[i.id,i.threadCount]),[[root.id,2]]);
  assert.deepEqual((await thread('&focus='+b.id)).items.map(i=>[i.id,i.nested]),[[root.id,false],[b.id,true]]);
  for(let i=0;i<30;i++)await publish(1,{parent,replyTo:a.id});
  const q='&branch='+root.id+'&sort=oldest';
  const page=await thread(q);
  assert.equal(page.items.length,30);
  assert.equal((await thread(q,page.next)).items.length,2);
  await act(1,'block',2);
  assert.deepEqual((await thread()).items.map(i=>[i.id,i.threadCount]),[[a.id,31]]);
});
