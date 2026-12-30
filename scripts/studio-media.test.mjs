import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {studioMedia} from '../server/studioMedia.ts';

test('private article images respect local drafts, public copies, references and the grace period', t=>{
 const db=new Database(':memory:');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'cb-studio-'));
 const uploads=path.join(root,'public');
 fs.mkdirSync(uploads);
 t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true})});
 db.exec(`CREATE TABLE users(id,status); INSERT INTO users VALUES(1,'active'),(2,'active');
 CREATE TABLE posts(body,cover_image_url); CREATE TABLE manuscripts(payload);
 CREATE TABLE manuscript_images(name,user_id);
 INSERT INTO manuscripts VALUES('studio-3.jpg');
 INSERT INTO posts VALUES('studio-4.jpg',null)`);
 const sweep=studioMedia(db,root,uploads);
 for(let i=1;i<=5;i++){
   const name='studio-'+i+'.jpg';
   db.prepare('INSERT INTO manuscript_images VALUES(?,?)').run(name,i===1?1:2);
   fs.writeFileSync(path.join(root,name),'test');
 }
 fs.writeFileSync(path.join(uploads,'studio-5.jpg'),'test');
 db.exec("UPDATE users SET status='deleted' WHERE id=2");
 assert.equal(sweep(true).removed,0);
 db.exec("UPDATE studio_retired SET since=datetime('now','-31 days')");
 assert.equal(sweep().reclaimable,1);
 assert.equal(sweep(true).removed,1);
 assert.equal(sweep(true).removed,0);
 assert.equal(fs.existsSync(path.join(root,'studio-2.jpg')),false);
 assert.equal(db.prepare("SELECT count(*) n FROM manuscript_images").get().n,4);
});
