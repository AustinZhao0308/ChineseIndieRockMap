// Run with node --test scripts/server-regression.test.mjs.
// Spawn a fresh local-only service with disposable DB, files and credentials.
// Never inherit a .env, deploy paths, signing keys or real user sessions.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import { tsImport } from 'tsx/esm/api';

const root = mkdtempSync(path.join(tmpdir(), 'map-regression-'));
const dbPath = path.join(root, 'test.db');
const uploads = path.join(root, 'uploads');
const players = path.join(root, 'players');
const adminKey = randomUUID();
const userKey = randomUUID();
const admin = jwt.sign({ role: 'admin', username: 'admin' }, adminKey);
const label = jwt.sign({ role: 'label', accountId: 1 }, adminKey);
const viewer = jwt.sign({ role: 'user', userId: 1 }, userKey);
let db, server, api;

before(async () => {
  const entry = fileURLToPath(new URL('../server.ts', import.meta.url));
  // PATH contains only this directory. The fake git binary creates a tiny
  // HTML fixture, never executes Git or opens a network connection.
  writeFileSync(path.join(root, 'git'), `#!${process.execPath}
    const fs = require('node:fs');
    const path = require('node:path');
    const directory = process.argv.at(-1);
    if (path.dirname(directory) !== process.env.PLAYER_SITES_DIR) process.exit(1);
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'index.html'), 'new');
    if (fs.existsSync('hold')) {
      fs.writeFileSync('ready', '');
      const interval = setInterval(() => { if (!fs.existsSync('hold')) clearInterval(interval); }, 10);
      setTimeout(() => process.exit(1), 4000).unref();
    }
  `, { mode: 0o700 });
  const preflight = path.join(root, 'fixture.mjs');
  writeFileSync(preflight, `
    import fs from 'node:fs';
    import path from 'node:path';
    globalThis.fetch = () => { throw new Error('External requests disabled in fixtures'); };
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (fs.existsSync('fail-swap') && path.basename(from).startsWith('.sync-')) throw new Error('Fixture failed swap');
      return rename(from, to);
    };
  `);
  server = spawn(process.execPath, ['--import', pathToFileURL(preflight).href, '--import', import.meta.resolve('tsx'), entry], {
    cwd: root, stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      NODE_ENV: 'production', HOST: '127.0.0.1', PORT: '0', PATH: root,
      DATABASE_PATH: dbPath, UPLOADS_DIR: uploads, PLAYER_SITES_DIR: players,
      ADMIN_PASSWORD_HASH: randomUUID(), JWT_SECRET: adminKey, USER_JWT_SECRET: userKey,
      APPLE_CLIENT_ID: 'fixture.invalid',
    },
  });
  await new Promise((resolve, reject) => {
    let log = '';
    server.once('error', reject);
    server.once('exit', code => reject(new Error(`Server exited with ${code}`)));
    server.stdout.on('data', chunk => {
      if (api) return;
      log += chunk;
      const port = log.match(/Server running on http:\/\/localhost:(\d+)\s/);
      if (port) {
        api = `http://127.0.0.1:${port[1]}/api`;
        resolve();
      }
    });
  });
  db = new Database(dbPath, { fileMustExist: true });
  db.exec(`
    INSERT INTO accounts (id, account_type, username, display_name, password_hash)
      VALUES (1, 'label', 'test-label', '测试厂牌', 'fixture');
    INSERT INTO users(id, display_name) VALUES (1, '听众');
    UPDATE bands SET label_account_id = 1;
    INSERT INTO org_follows(user_id,kind,target) SELECT 1,'band',id FROM bands WHERE band_id = 'hedgehog';
  `);
  await writeEvent('', concert);
  await writeEvent('', { ...concert, slug: 'two' });
}, { timeout: 20000 });

after(async () => {
  db?.close();
  if (server?.pid && server.exitCode == null && !server.signalCode) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  rmSync(root, { recursive: true, force: true });
});

async function request(url, { method = 'GET', token, body, status = 200, clientIp } = {}) {
  const headers = {};
  if (clientIp) headers['X-Forwarded-For'] = clientIp;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body != null && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const response = await fetch(api + url, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(8000) });
  const data = await response.json();
  assert.equal(response.status, status, `${method} ${url} returned ${response.status} ${data?.error ?? ''}`);
  if (token) assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  return data;
}

const concert = {
  slug: 'one', title: '测试演出', date_str: '2026', location: '北京', address: '测试地址', description: '测试介绍',
  is_active: true, label_account_id: 1,
  lineup: [{ day: '第一天', bandIds: ['hedgehog', 'carsick-cars', 'hedgehog'] }],
  stops: [{ venue_id: 'school-bar', guestBandIds: ['hedgehog'] }],
};

const writeEvent = (url, body, status = 200, token = admin) => request('/featured_events' + url, {
  method: url ? 'PUT' : 'POST', token, body, status,
});

test('failed edits and label edits preserve the featured slot', async () => {
  const { id } = await request('/featured_events/one');
  await writeEvent('/' + id, concert);
  await writeEvent('', concert, 400);
  await writeEvent('/99999', { ...concert, slug: 'missing' }, 404);
  await writeEvent('/' + id, { ...concert, is_active: false, title: '厂牌修改' }, 200, label);
  assert.equal((await request('/featured_events/active')).title, '厂牌修改');
  const second = await request('/featured_events/two');
  await writeEvent('/' + second.id, { ...concert, slug: 'two' });
  await writeEvent('/' + second.id, concert, 400);
  assert.equal((await request('/featured_events/active')).id, second.id);
  assert.equal(db.prepare('SELECT count(*) FROM featured_events WHERE is_active = 1').pluck().get(), 1);
  const csv = await writeEvent('', { title: '第三场', location: '成都', date_str: '2027', intro: 'CSV 介绍' });
  assert.equal((await request('/featured_events/' + csv.id)).description, 'CSV 介绍');
});

test('event, label and band responses preserve order and separate liked state by listener', async () => {
  const active = await request('/featured_events/active', { token: viewer });
  assert.deepEqual(active.lineup[0].bands.map(b => b.id), concert.lineup[0].bandIds);
  assert.equal(active.stops[0].venue.id, 'school-bar');
  assert.equal(active.stops[0].guestBands[0].label.display_name, '测试厂牌');
  assert.equal(active.stops[0].guestBands[0].viewerHasCheered, true);
  const guest = await request('/featured_events/two');
  assert.equal(guest.lineup[0].bands[0].cheerCount, 1);
  assert.equal(guest.lineup[0].bands[0].viewerHasCheered, false);
  const bands = await request('/bands', { token: viewer });
  const band = bands.find(b => b.band_id === 'hedgehog');
  assert.equal(band.viewerHasCheered, true);
  assert.equal(band.id, active.stops[0].guestBands[0].dbId);
  assert.equal(band.label.display_name, '测试厂牌');
  assert.ok(!('public_slug' in band));
  const { events } = await request('/labels/test-label/archive');
  assert.equal(events[0].slug, 'two');
  assert.equal(events[1].slug, 'one');
  db.prepare('UPDATE featured_events SET lineup = ?, stops = ? WHERE slug = ?')
    .run('[null,{"bandIds":"typo"},{"bandIds":["missing","hedgehog"]}]', '[null,{"venue_id":"missing"}]', 'one');
  const legacy = (await request('/events/archive')).events.find(row => row.slug === 'one');
  assert.deepEqual(legacy.lineup[0].bands, []);
  assert.equal(legacy.lineup[1].bands[0].id, 'hedgehog');
  assert.equal(legacy.stops[0].venue, null);
});

test('feed, post and bookmarks agree on scheduled visibility without deleting saves', async () => {
  db.exec(`
    INSERT INTO posts(slug, title, content_type, status, featured_event_id) SELECT 'published','测试','event','published',id FROM featured_events WHERE slug = 'two';
    INSERT INTO posts(slug, title, content_type, status, published_at) VALUES ('later', '未来', 'article', 'published', datetime('now', '+1 day'));
    INSERT INTO user_saved_posts(user_id, post_id) SELECT 1, id FROM posts;
  `);
  const { posts } = await request('/feed?limit=1.5', { token: viewer });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].viewerHasSaved, true);
  assert.equal(posts[0].event.slug, 'two');
  assert.deepEqual((await request('/account/bookmarks', { token: viewer })).posts, posts);
  await request('/posts/later', { status: 404 });
  const id = db.prepare("SELECT id FROM posts WHERE slug = 'later'").pluck().get();
  await request('/account/bookmarks/' + id, { method: 'POST', token: viewer, status: 404 });
  db.prepare('UPDATE posts SET published_at = NULL WHERE id = ?').run(id);
  assert.equal((await request('/account/bookmarks', { token: viewer })).posts.length, 2);
});

test('upload paths, nested inventories and shared images stay consistent', async () => {
  for (const [url, prefix] of [
    ['/upload', '/uploads/'],
    ['/events/one/upload/qr', '/uploads/events/one/qr/'],
    ['/events/one/upload/recap/first', '/uploads/events/one/recap/first/'],
  ]) {
    const body = new FormData();
    body.set('image', new Blob(['fixture'], { type: 'image/png' }), 'fixture.png');
    const result = await request(url, { token: admin, body, method: 'POST' });
    assert.ok(result.url.startsWith(prefix));
  }
  const url = '/uploads/shared.png';
  writeFileSync(path.join(uploads, 'shared.png'), 'fixture');
  db.prepare('UPDATE bands SET image_url = ? WHERE band_id = ?').run(url, 'hedgehog');
  const { summary, assets } = await request('/admin/assets', { token: admin });
  assert.equal(summary.totalCount, 4);
  assert.equal(summary.usedCount, 1);
  assert.equal(assets.find(asset => asset.url === url).used, true);
  await request('/admin/assets', { token: admin, method: 'DELETE', body: { url }, status: 409 });
  assert.ok(existsSync(path.join(uploads, 'shared.png')));
  const { lastInsertRowid } = db.prepare("INSERT INTO album_players(slug, title, github_url, site_url) VALUES ('test', 'Test', '', '')").run();
  const storage = () => request('/album_players/' + lastInsertRowid + '/storage', { token: admin });
  assert.deepEqual(await storage(), { synced: false, bytes: 0, file_count: 0 });
  mkdirSync(path.join(players, 'test', 'nested'), { recursive: true });
  writeFileSync(path.join(players, 'test', 'nested', 'example.txt'), 'example');
  assert.deepEqual(await storage(), { synced: true, bytes: 7, file_count: 1 });
});

test('invalid forms return JSON errors and the service remains responsive', async () => {
  await request('/login', { body: { password: 123 }, method: 'POST', status: 400 });
  await request('/accounts', { token: admin, body: { username: [] }, method: 'POST', status: 400 });
  await request('/accounts/1', { token: admin, method: 'PUT', body: {
    account_type: 'label', username: 'test-label', display_name: '已修改',
  } });
  assert.equal(db.prepare('SELECT password_hash FROM accounts WHERE id = 1').pluck().get(), 'fixture');
  assert.equal((await request('/featured_events/two')).label.display_name, '已修改');
  assert.equal((await request('/account/me', { token: viewer })).user.displayName, '听众');
});

test('competing writes cannot replace, remove or redirect a syncing player', { skip: process.platform === 'win32' }, async () => {
  const body = { slug: 'live', title: '目录测试', github_url: 'https://github.com/example/fixture' };
  const { id } = await request('/album_players', { token: admin, method: 'POST', body });
  const endpoint = '/album_players/' + id;
  const read = slug => readFileSync(path.join(players, slug, 'index.html'), 'utf8');
  const row = () => db.prepare('SELECT slug, site_url FROM album_players WHERE id = ?').get(id);
  writeFileSync(path.join(players, 'live', 'index.html'), 'old');
  const hold = path.join(root, 'hold');
  writeFileSync(hold, '');
  const renamed = { ...body, slug: 'renamed' };
  const pending = request(endpoint, { token: admin, method: 'PUT', body: renamed });
  try {
    for (let i = 0; i < 200 && !existsSync(path.join(root, 'ready')); i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(existsSync(path.join(root, 'ready')));
    await request(endpoint, { method: 'DELETE', token: admin, status: 409 });
    await request(endpoint + '/sync', { method: 'POST', token: admin, status: 409 });
    await request('/album_players', { method: 'POST', token: admin, body: renamed, status: 409 });
    assert.equal(read('live'), 'old');
    assert.equal(row().slug, 'live');
  } finally {
    rmSync(hold);
    await pending;
  }
  assert.equal(read('renamed'), 'new');
  assert.equal(row().site_url, '/player-sites/renamed/index.html');
  assert.ok(!existsSync(path.join(players, 'live')));

  writeFileSync(path.join(players, 'renamed', 'index.html'), 'working');
  writeFileSync(path.join(root, 'fail-swap'), '');
  await request(endpoint, { method: 'PUT', token: admin, body, status: 400 });
  await request(endpoint + '/sync', { method: 'POST', token: admin, status: 400 });
  assert.equal(read('renamed'), 'working');
  assert.equal(row().slug, 'renamed');
  rmSync(path.join(root, 'fail-swap'));
  await request(endpoint + '/sync', { method: 'POST', token: admin });
  assert.equal(read('renamed'), 'new');
  await request(endpoint, { method: 'DELETE', token: admin });
  assert.ok(!existsSync(path.join(players, 'renamed')));
  assert.equal(row(), undefined);
});

test('a new or renamed player never claims an existing directory, even between clone and save', { skip: process.platform === 'win32' }, async () => {
  const body = { slug: 'unregistered', title: '测试', github_url: 'https://github.com/example/fixture' };
  const create = () => request('/album_players', { method: 'POST', token: admin, body, status: 409 });
  const directory = path.join(players, body.slug);
  const file = path.join(directory, 'index.html');
  rmSync(path.join(root, 'ready'), { force: true });
  writeFileSync(path.join(root, 'hold'), '');
  const pending = create();
  try {
    for (let i = 0; i < 200 && !existsSync(path.join(root, 'ready')); i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(existsSync(path.join(root, 'ready')));
    mkdirSync(directory);
    writeFileSync(file, 'untouched');
  } finally {
    rmSync(path.join(root, 'hold'));
    await pending;
  }
  await create();
  const { id } = await request('/album_players', { method: 'POST', token: admin, body: { ...body, slug: 'valid' } });
  await request('/album_players/' + id, { method: 'PUT', token: admin, body, status: 409 });
  assert.equal(readFileSync(file, 'utf8'), 'untouched');
  assert.equal(readFileSync(path.join(players, 'valid', 'index.html'), 'utf8'), 'new');
  assert.equal(db.prepare('SELECT slug FROM album_players WHERE id = ?').pluck().get(id), 'valid');
  assert.equal(db.prepare('SELECT 1 FROM album_players WHERE slug = ?').get(body.slug), undefined);
});

test('legacy slugs sharing a normalized path cannot overwrite or delete one another', { skip: process.platform === 'win32' }, async () => {
  const insert = db.prepare("INSERT INTO album_players(slug, title, github_url, site_url) VALUES (?, 'Test', 'https://github.com/example/fixture', '')");
  const first = insert.run('Old Alias').lastInsertRowid;
  const second = insert.run('old-alias').lastInsertRowid;
  const directory = path.join(players, 'old-alias');
  mkdirSync(directory);
  writeFileSync(path.join(directory, 'index.html'), 'legacy');
  for (const id of [first, second]) {
    await request('/album_players/' + id + '/sync', { token: admin, method: 'POST', status: 409 });
    await request('/album_players/' + id, { token: admin, method: 'DELETE', status: 409 });
    assert.ok(db.prepare('SELECT 1 FROM album_players WHERE id = ?').get(id));
  }
  assert.equal(readFileSync(path.join(directory, 'index.html'), 'utf8'), 'legacy');
});

test('account registration, login and password updates return the same user', async () => {
  const username = '测试用户';
  const password = randomUUID();
  const newPassword = randomUUID();
  const credentials = (action, body, token, status = 200) => request('/auth/password/' + action, {
    method: 'POST', body, token, status,
  });
  const session = await credentials('register', { username, password }, undefined, 201);
  assert.equal(session.needsCredentials, false);
  assert.equal(session.user.username, username);
  const { user } = await request('/account/me', { token: session.token });
  assert.deepEqual(user, session.user);
  await credentials('change', { currentPassword: password, newPassword }, session.token);
  const next = await credentials('login', { username, password: newPassword });
  assert.deepEqual(next.user, user);
});

test('editing a removed map record is reported instead of claiming success', async () => {
  for (const resource of ['bands', 'venues', 'rehearsal_rooms', 'spots']) {
    await request('/' + resource + '/99999', { method: 'PUT', token: admin, body: {}, status: 404 });
  }
});

test('post edits reject stale saves, archives and deletes without dropping newer text or bookmarks', async () => {
  const original = { title: 'First', slug: 'editing', body: 'Original', status: 'published', contentType: 'article' };
  const { id } = await request('/admin/posts', { token: admin, method: 'POST', status: 201, body: original });
  const path = '/admin/posts/' + id;
  const read = async () => (await request(path, { token: admin })).post;
  const first = await read();
  const stale = { ...first, expectedUpdatedAt: first.updatedAt };
  const { updatedAt } = await request(path, { token: admin, method: 'PUT', body: { ...stale, body: 'New content' } });
  assert.ok(updatedAt && updatedAt !== first.updatedAt);
  db.prepare('INSERT INTO user_saved_posts(user_id,post_id) VALUES (1,?)').run(id);
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    await request(path, { token: admin, method, body: { ...stale, status: 'archived' }, status: 409 });
  }
  assert.ok(db.prepare('SELECT 1 FROM user_saved_posts WHERE post_id=?').get(id));
  assert.equal((await read()).status, 'published');
  await request(path, { token: admin, method: 'PATCH', body: { status: 'archived', expectedUpdatedAt: updatedAt, body: 'Stale' } });
  const archived = await read();
  assert.equal(archived.status, 'archived');
  assert.equal(archived.body, 'New content');
  assert.notEqual(archived.updatedAt, updatedAt);
  await request(path, { token: admin, method: 'PUT', body: original });
  assert.equal((await read()).body, original.body);
  await request(path, { token: admin, method: 'DELETE' });
});

test('updating band contact details preserves the label, visible name and listener state', async () => {
  const find = async () => (await request('/bands', { token: viewer })).find(row => row.band_id === 'hedgehog');
  const band = await find();
  const contact = 'test@music.example';
  await request('/bands/' + band.id, { method: 'PUT', token: admin, body: { ...band, contact_info: contact } });
  const edited = await find();
  assert.equal(edited.contact_info, contact);
  assert.deepEqual({ ...edited, contact_info: band.contact_info }, band);
});

const bandDraft = {
  name_zh: '链接测试乐队', genre: 'Indie Rock', intro: '乐队介绍', province_id: 'Beijing', city_id: 'Beijing',
};

async function submitBand(values, { targetId, original, image, token, status = 201 } = {}) {
  const body = new FormData();
  body.set('submission', JSON.stringify({ kind: 'band', values, targetId, original }));
  if (image) body.set('image', new Blob([image], { type: 'image/png' }), 'cover.png');
  return request('/map-submissions', { method: 'POST', body, token, status });
}

test('reviewers can preview private covers and only the chosen image becomes public', async () => {
  const { mapEntrySnapshot } = await tsImport('../src/lib/mapSubmissions.ts', import.meta.url);
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const draft = { ...bandDraft, name_zh: '封面测试乐队' };
  const readBand = async () => (await request('/bands')).find(b => b.name_zh === draft.name_zh);
  const approve = (id, values, includeImage) => request('/admin/map-submissions/' + id + '/review', {
    token: admin, method: 'POST', body: { decision: 'approve', values, includeImage },
  });
  const { id,receipt } = await submitBand(draft, { image });
  assert.ok(receipt && receipt.length>20);
  const check=(code,status=200)=>request('/map-submissions/status',{method:'POST',body:{receipt:code},status});
  await check(String(id),404);
  assert.equal((await check(receipt)).status,'pending');
  assert.notEqual(db.prepare('SELECT digest FROM map_receipts WHERE submission=?').get(id).digest,receipt);
  assert.ok(!(await request('/map-submissions/mine',{token:viewer})).items.some(row=>row.id===id));
  const { items } = await request('/admin/map-submissions', { token: admin });
  const pending = items.find(row => row.id === id);
  assert.equal(pending.has_image, 1);
  assert.equal(pending.payload.image_url, '');
  const path = '/map-submissions/' + id + '/image';
  const preview = api + '/admin' + path;
  assert.equal((await fetch(api + path)).status, 404);
  assert.equal((await fetch(preview)).status, 401);
  await request('/admin' + path, { token: label, status: 403 });
  const response = await fetch(preview, { headers: { Authorization: 'Bearer ' + admin } });
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), image);

  await approve(id, pending.payload, true);
  const reviewed=await check(receipt);
  assert.equal(reviewed.status,'approved');
  assert.equal(reviewed.note,null);
  assert.ok(!('payload' in reviewed) && !('image' in reviewed));
  const band = await readBand();
  assert.equal(band.image_url, '/api' + path);
  assert.deepEqual(Buffer.from(await (await fetch(api + path)).arrayBuffer()), image);

  const original = mapEntrySnapshot('band', band);
  for (const image_url of ['', 'https://example.org/replacement.png']) {
    const values = { ...original, image_url };
    const correction = await submitBand(values, { targetId: band.id, original, image });
    await approve(correction.id, values, false);
    assert.equal((await readBand()).image_url, image_url || band.image_url);
    assert.equal((await fetch(api + '/map-submissions/' + correction.id + '/image')).status, 404);
  }
  assert.equal((await fetch(api + path)).status, 404);
});

test('band registration and link-only corrections publish only after review and respect newer edits', async () => {
  const { mapEntrySnapshot } = await tsImport('../src/lib/mapSubmissions.ts', import.meta.url);
  const netease = { platform: 'netease', label: '', url: 'https://music.163.com/artist?id=123' };
  const xhs = { platform: 'xiaohongshu', label: '', url: 'https://www.xiaohongshu.com/user/profile/artist' };
  const spotify = { platform: 'spotify', label: '', url: 'https://open.spotify.com/artist/demo' };
  const custom = { platform: 'other', label: '巡演日程', url: 'https://example.org/tour' };
  const links = [netease, xhs, spotify];
  const readBand = async () => (await request('/bands')).find(b => b.name_zh === bandDraft.name_zh);
  const approve = async (submission, status = 200) => {
    const { items } = await request('/admin/map-submissions', { token: admin });
    const pending = items.find(row => row.id === submission.id);
    await request('/admin/map-submissions/' + submission.id + '/review', {
      method: 'POST', token: admin, status, body: { decision: 'approve', values: pending.payload },
    });
  };

  const registration = await submitBand({ ...bandDraft, links }, {token:viewer});
  assert.equal(registration.receipt,null);
  const myStatus=async()=> (await request('/map-submissions/mine',{token:viewer})).items.find(row=>row.id===registration.id);
  assert.equal((await myStatus()).status,'pending');
  await request('/map-submissions/mine',{status:401});
  assert.equal(await readBand(), undefined);
  await approve(registration);
  assert.equal((await myStatus()).status,'approved');
  const band = await readBand();
  assert.equal(band.netease_url, netease.url);
  assert.equal(band.xiaohongshu_url, xhs.url);
  const published = async () => (await request('/band-hubs/' + band.id)).links;
  assert.deepEqual(await published(), [spotify, netease, xhs]);

  const correct = async (before, after, status = 201) => {
    const original = mapEntrySnapshot('band', { ...await readBand(), links: before });
    return submitBand({ ...original, links: after }, { targetId: band.id, original, status });
  };
  await correct(links, links, 400);
  const addition = await correct(links, [...links, custom]);
  assert.deepEqual(await published(), [spotify, netease, xhs]);
  await approve(addition);
  assert.deepEqual(await published(), [spotify, custom, netease, xhs]);
  await approve(await correct([...links, custom], links));
  assert.deepEqual(await published(), [spotify, netease, xhs]);

  // Older forms only knew the two legacy URLs. Editing a bio must not clear other platforms.
  const original = mapEntrySnapshot('band', band);
  delete original.links;
  await approve(await submitBand({ ...original, intro: '新介绍' }, { targetId: band.id, original }));
  assert.equal((await readBand()).intro, '新介绍');
  assert.deepEqual(await published(), [spotify, netease, xhs]);

  const removal = await correct(links, [netease, xhs]);
  const before = await readBand();
  await request('/bands/' + band.id, {
    method: 'PUT', token: admin, body: { ...before, band_hub: { links: [...links, custom] } },
  });
  assert.deepEqual(await readBand(), before);
  await approve(removal, 409);
  await request('/admin/map-submissions/'+removal.id+'/review',{
    token:admin,method:'POST',body:{decision:'reject',reason:'请补充最新地址'},
  });
  const declined=await request('/map-submissions/status',{method:'POST',body:{receipt:removal.receipt}});
  assert.equal(declined.status,'rejected');
  assert.equal(declined.note,'请补充最新地址');
  await correct(links, [netease, xhs], 409);
  assert.deepEqual(await published(), [spotify, custom, netease, xhs]);
  await approve(await correct([...links, custom], []));
  assert.deepEqual(await published(), []);
});

test('admin bio saves keep all platform links and the reserved artist address', async () => {
  const links = [
    { platform: 'netease', label: '', url: 'https://music.163.com/artist?id=12345' },
    { platform: 'xiaohongshu', label: '', url: 'https://xhslink.com/a/artist' },
    { platform: 'threads', label: '', url: 'https://www.threads.com/@artist' },
    { platform: 'douyin', label: '', url: 'https://v.douyin.com/artist/' },
  ];
  const fields = { ...bandDraft, name: 'Link sample', name_zh: '管理测试', band_id: 'links-admin-test',
    province_zh: '北京市', city_zh: '北京', label_account_id: 1 };
  const band_hub = { slug: 'links-admin-test', links };
  const { id } = await request('/bands', { method: 'POST', token: admin, body: { ...fields, band_hub } });
  const save = (body, token = admin, status = 200) =>
    request('/bands/' + id, { method: 'PUT', token, status, body: { ...fields, ...body } });
  await save({ intro: '仅修改介绍' });
  await save({ band_hub: { ...band_hub, links: [] } }, label, 403);
  await save({ intro: '不应生效', band_hub: { ...band_hub, links: [{ ...links[2], platform: 'instagram' }] } }, admin, 400);
  const edited = await request('/admin/music-catalog/bands/' + id, { token: admin });
  assert.deepEqual(edited.links, links);
  const profile = await request('/band-hubs/links-admin-test');
  assert.equal(profile.band.intro, '仅修改介绍');
  assert.equal(profile.links.length, 4);
});

test('public band submissions reject invalid links and release-only players', async () => {
  for (const link of [
    { platform: 'website', label: '', url: 'not a URL' },
    { platform: 'spotify', label: '', url: 'https://example.org/' },
    { platform: 'other', label: '', url: 'https://example.org/' },
    { platform: 'player', label: '', url: '/player-sites/demo/' },
  ]) await submitBand({ ...bandDraft, links: [link] }, { status: 400 });
});

test('genre exploration exposes only small public cards, distinct from the main directory', async () => {
  const cards = await request('/genres/bands');
  const full = await request('/bands');
  assert.ok(cards.length);
  assert.deepEqual(cards, full.map(({ id, name, name_zh, city_zh, image_url, genre, cheerCount }) =>
    ({ id, name, name_zh, city_zh, image_url, genre, cheerCount })));
  const first = cards[0];
  const change = db.prepare('UPDATE bands SET genre = ? WHERE id = ?');
  try {
    change.run('Test genre', first.id);
    assert.equal((await request('/genres/bands'))[0].genre, 'Test genre');
  } finally {
    change.run(first.genre, first.id);
  }
});

test('guest lists revalidate across both local and external writes and never mix viewer state', async () => {
  const getGuest = () => request('/bands');
  const band = rows => rows.find(row => row.band_id === 'hedgehog');
  const initial = band(await getGuest());
  const detail = '/bands/' + initial.id + '/cheers';
  assert.equal(initial.viewerHasCheered, false);
  assert.equal(band(await request('/bands', { token: viewer })).viewerHasCheered, true);
  assert.deepEqual(band(await getGuest()), initial);

  const first = await fetch(api + '/bands');
  const etag = first.headers.get('etag');
  assert.ok(etag);
  assert.match(first.headers.get('vary'), /Authorization/);
  assert.deepEqual(band(await first.json()), initial);
  const headers = { 'If-None-Match': etag, 'Cache-Control': 'max-age=0' };
  assert.equal((await fetch(api + '/bands', { headers })).status, 304);

  await request(detail, { method: 'DELETE', token: viewer });
  const changed = await fetch(api + '/bands', { headers });
  assert.equal(changed.status, 200);
  assert.equal(band(await changed.json()).cheerCount, initial.cheerCount - 1);
  await request(detail, { method: 'POST', token: viewer, status: 201 });
  assert.deepEqual(band(await getGuest()), initial);

  // The test DB handle is a second connection, not the server's writer.
  const archive = async () => (await request('/events/archive')).events.find(event => event.slug === 'two');
  const old = await archive();
  assert.deepEqual(await archive(), old);
  db.prepare('UPDATE accounts SET display_name = ? WHERE id = 1').run('新厂牌名');
  assert.equal((await archive()).label.display_name, '新厂牌名');
  assert.equal(band(await getGuest()).label.display_name, '新厂牌名');
  db.prepare('UPDATE accounts SET display_name = ? WHERE id = 1').run(initial.label.display_name);
});

test('repeated post reads always check the exact body, publication and viewer', async () => {
  const id = db.prepare("INSERT INTO posts(slug,title,body,content_type,status) VALUES ('memo','Test',?,'article','published')")
    .run('<p>first</p><script>ignored</script>').lastInsertRowid;
  const read = async token => (await request('/posts/memo', { token })).post;
  assert.equal((await read()).body, '<p>first</p>');
  await request('/account/bookmarks/' + id, { method: 'POST', token: viewer, status: 201 });
  assert.equal((await read(viewer)).viewerHasSaved, true);
  assert.equal((await read()).viewerHasSaved, false);
  db.prepare('UPDATE posts SET body = ? WHERE id = ?').run('<p>changed</p><iframe>ignored</iframe>', id);
  assert.equal((await read()).body, '<p>changed</p>ignored');
  db.prepare("UPDATE posts SET status = 'archived' WHERE id = ?").run(id);
  await request('/posts/memo', { status: 404 });
});

test('app user pagination orders equal timestamps and preserves identity, status and nickname filters', async () => {
  const insert = db.prepare('INSERT INTO users(display_name, status) VALUES (?, ?)');
  const ids = db.transaction(() => Array.from({ length: 52 }, (_, n) =>
    insert.run('PageSample-' + n, n === 0 ? 'deleted' : 'active').lastInsertRowid))();
  db.prepare("INSERT INTO auth_identities(user_id, provider, provider_subject) VALUES (?, 'apple', 'fixture-subject')").run(ids[51]);
  const page = n => request('/admin/app-users?q=pagesample&page=' + n, { token: admin });
  const first = await page(0), second = await page(1);
  assert.deepEqual(first.users.map(row => row.id), ids.slice(2).reverse());
  assert.equal(first.users[0].hasApple, true);
  assert.equal(first.users[1].hasApple, false);
  assert.equal(first.hasMore, true);
  assert.deepEqual(second.users.map(row => row.id), [ids[1]]);
  assert.equal(second.hasMore, false);
});

test('only fingerprinted build outputs are immutable, never a fallback response or editable files', async () => {
  for (const name of ['dist/assets/app-12Efgh_X.js', 'dist/assets/style-1234AbCd.css', 'dist/assets/plain.js',
    'dist/index.html', 'dist/brand/icon-1234AbCd.png', 'uploads/photo-1234AbCd.png', 'players/file-1234AbCd.js']) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'sample');
  }
  const headers = async url => {
    const response = await fetch(new URL(url, api));
    assert.equal(await response.text(), 'sample');
    return response.headers.get('cache-control') || '';
  };
  for (const url of ['/assets/app-12Efgh_X.js', '/assets/style-1234AbCd.css']) {
    assert.equal(await headers(url), 'public, max-age=31536000, immutable');
  }
  for (const url of ['/assets/plain.js', '/assets/missing-1234AbCd.js', '/', '/events', '/brand/icon-1234AbCd.png',
    '/uploads/photo-1234AbCd.png', '/player-sites/file-1234AbCd.js']) {
    assert.doesNotMatch(await headers(url), /immutable/);
  }
});

test('anonymous map compression preserves JSON and auth isolation', async () => {
  const get = headers => fetch(api + '/bands', { headers });
  const identity = await get({ 'Accept-Encoding': 'identity' });
  const gzip = await get({ 'Accept-Encoding': 'gzip' });
  assert.equal(gzip.headers.get('content-encoding'), 'gzip');
  assert.match(gzip.headers.get('vary'), /Accept-Encoding/i);
  assert.deepEqual(await gzip.json(), await identity.json());
  const privateList = await get({ 'Accept-Encoding': 'gzip', Authorization: 'Bearer ' + viewer });
  assert.equal(privateList.headers.get('content-encoding'), null);
  assert.match(privateList.headers.get('cache-control'), /no-store/);
});

test('map thumbnail conversion falls back to the original on invalid image data', async () => {
  const base = new URL('/map-thumbs/', api);
  writeFileSync(path.join(uploads, 'test-invalid.jpg'), 'invalid');
  const fallback = await fetch(new URL('test-invalid.jpg', base), { redirect: 'manual' });
  assert.equal(fallback.status, 302);
  assert.equal(fallback.headers.get('location'), '/uploads/test-invalid.jpg');
  assert.equal((await fetch(new URL('missing.jpg', base))).status, 404);
  assert.equal((await fetch(new URL('invalid.svg', base))).status, 404);
});

test('community gates writes, moderates images, preserves author isolation and publishes via existing articles', async () => {
  const member = () => {
    const id = db.prepare('INSERT INTO users(display_name) VALUES (?)').run(randomUUID()).lastInsertRowid;
    return {id,token:jwt.sign({role:'user',userId:id},userKey)};
  };
  const a=member(),b=member();
  const send=(url,token,body,status=200,method='POST')=>request(url,{token,method,body,status});
  const mod=(kind,id,reason='',version='1')=>send('/moderation',admin,{kind,id,reason,version});
  const pub=(body,status=200)=>send('/community/publish',a.token,{nonce:randomUUID(),text:'现场',...body},status);
  const list=(mode='latest',value=0,token)=>request('/community/list/'+mode+'/'+value+'/0',{token});
  await pub({phone:'fake'},403);
  await request('/studio/posts',{token:a.token,status:403});
  await request('/moderation',{token:a.token,status:403});
  assert.equal((await list()).canPost,false);
  db.prepare("INSERT INTO auth_identities(user_id,provider,provider_subject) VALUES(?,'phone',?)").run(a.id,randomUUID());
  const nonce=randomUUID();
  const first=await pub({nonce,topic:'听歌'});
  assert.equal((await pub({nonce,topic:'听歌'})).id,first.id);
  await pub({nonce},409);
  assert.equal((await list('topic','听歌')).items[0].id,first.id);
  await send('/community/action',b.token,{kind:'follow',enabled:true,target:a.id});
  assert.equal((await list('following',0,b.token)).items[0].id,first.id);
  await pub({parent:first.id});
  assert.equal((await list('comments',first.id)).items.length,1);
  await mod('block',undefined,'禁词');
  await pub({text:'禁 词'},422);
  const sharp=(await import('sharp')).default;
  const image=(await sharp({create:{width:32,height:32,channels:3,background:'red'}}).jpeg().toBuffer()).toString('base64');
  const photo=await pub({images:[{image,thumb:image}]});
  assert.equal(photo.state,'pending');
  const queue=await request("/moderation?scope=queue",{token:admin});
  assert.equal(queue.pending.find(item=>item.id===photo.id).images.length,1);
  assert.equal(queue.users.length,0);
  const file=(await list('mine',0,a.token)).items[0].images[0];
  assert.equal((await fetch(new URL(file,api))).status,404);
  await mod('allow',photo.id);
  assert.equal((await fetch(new URL(file,api))).status,200);
  for(const user of [a,b])await mod('grant',user.id);
  const payload=new FormData();
  payload.append('image',new Blob([Buffer.from(image,'base64')],{type:'image/jpeg'}),'cover.jpg');
  const upload=await fetch(api+'/studio/image/cover',{method:'POST',headers:{Authorization:'Bearer '+a.token},body:payload});
  assert.equal(upload.status,200);
  const {url}=await upload.json();
  const coverURL=new URL(url,api);
  assert.equal((await fetch(coverURL)).status,404);
  const cookie=upload.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(coverURL,{headers:{cookie}})).status,200);
  const post={coverImageURL:url,title:'现场回顾',summary:'本周',body:'<p>正文</p><script>test()</script>'};
  await send('/studio/posts',b.token,post,400);
  const saved=await send('/studio/posts',a.token,post);
  const route='/studio/posts/'+saved.id;
  await request(route,{token:b.token,status:404});
  const submit=expectedUpdatedAt=>send(route,a.token,{...post,status:'published',expectedUpdatedAt},200,'PUT');
  await submit('1');
  const m=(await request('/moderation',{token:admin})).posts[0];
  assert.doesNotMatch(m.body,/script/);
  await mod('return',saved.id,'补充','2');
  await submit('3');
  await mod('approve',saved.id,'','4');
  const entry=(await list('articles')).items[0];
  assert.equal(entry.userId,a.id);
  assert.equal((await fetch(coverURL)).status,200);
  await send('/community/action',b.token,{kind:'save',target:entry.id,enabled:true});
  assert.equal((await list('saved',0,b.token)).items[0].id,entry.id);
  assert.equal((await request('/posts/'+entry.article,{token:b.token})).post.viewerHasSaved,true);
  assert.equal((await request('/posts/'+entry.article)).post.title,post.title);
  for(const enabled of [true,false]){
    await send('/community/action',b.token,{kind:'block',target:a.id,enabled});
    assert.equal((await request('/community/blocked',{token:b.token})).length,Number(enabled));
    assert.equal((await list('profile',a.id,b.token)).items.length===0,enabled);
  }
  // Exercise the editorial restore of an existing, moderated manuscript.
  // The report/removal endpoints themselves are exercised below on a photo.
  db.prepare("UPDATE posts SET status='archived' WHERE id=?").run(entry.article);
  db.prepare("UPDATE conversations SET state='removed',reason='文章待勘误' WHERE id=?").run(entry.id);
  assert.equal((await request(route,{token:a.token})).post.state,'archived');
  await request('/posts/'+entry.article,{status:404});
  const editPath='/admin/posts/'+entry.article;
  const oldArticle=(await request(editPath,{token:admin})).post;
  await send(editPath,admin,{...oldArticle,status:'published',title:'校对版',body:'更正内容',expectedUpdatedAt:oldArticle.updatedAt},200,'PUT');
  const corrected=(await request(route,{token:a.token})).post;
  assert.equal(corrected.state,'published');
  assert.equal(corrected.body,'更正内容');
  assert.equal((await list('articles')).items.find(r=>r.id===entry.id).title,'校对版');
  assert.equal((await request('/posts/'+entry.article,{token:b.token})).post.viewerHasSaved,true);
  await send('/community/action',b.token,{kind:'report',target:photo.id,enabled:true});
  const report=(await request('/moderation',{token:admin})).reports[0];
  const mediaPaths = id => db.prepare('SELECT name FROM community_media WHERE item=?').all(id).map(row=>path.join(uploads+'-community',row.name));
  const paths = mediaPaths(photo.id);
  assert.equal(paths.length,2);
  assert.ok(paths.every(existsSync));
  await mod('remove',report.id,'测试下架');
  assert.ok(!paths.some(existsSync));
  const own=await pub({images:[{image}]});
  const ownPaths=mediaPaths(own.id);
  assert.equal(ownPaths.length,2);
  await send('/community/action',b.token,{kind:'delete',enabled:true,target:own.id},403);
  assert.ok(ownPaths.every(existsSync));
  await send('/community/action',a.token,{kind:'delete',enabled:true,target:own.id});
  assert.ok(!ownPaths.some(existsSync));
  assert.equal((await fetch(new URL(file,api))).status,404);
  const identities=(await request('/moderation/identities',{token:admin})).items;
  assert.ok(identities.length>0);
  const {kind,id}=identities[0];
  const memberRoute='/community/person/'+a.id;
  await request('/moderation/identities',{token:b.token,status:403});
  await mod('verify',a.id,kind+':'+id);
  assert.equal((await request(memberRoute)).identities[0].id,id);
  await mod('unverify',a.id,kind+':'+id);
  assert.deepEqual((await request(memberRoute)).identities,[]);
  await mod('revoke',a.id);
  await request(route,{token:a.token,status:403});
});

test('lost-response recovery accepts a compressed reply photo beyond the default JSON limit',async()=>{
  const id=db.prepare('INSERT INTO users(display_name) VALUES (?)').run('摄影师').lastInsertRowid;
  const token=jwt.sign({role:'user',userId:id},userKey);
  const parent=db.prepare("INSERT INTO conversations(user_id,text) VALUES(1,'活动照片')").run().lastInsertRowid;
  const sharp=(await import('sharp')).default;
  const image=(await sharp(randomBytes(400*400*3),{raw:{width:400,height:400,channels:3}})
    .jpeg({quality:90}).toBuffer()).toString('base64');
  assert.ok(image.length>100*1024);
  const body={parent,text:'这是现场',images:[{image}],nonce:randomUUID()};
  // The local fixture shares a single process and mutation quota across tests.
  // Give this photographer an independent test client through the loopback proxy.
  const clientIp='192.0.2.100';
  const post=path=>request('/community/'+path,{method:'POST',token,body,clientIp});
  const result=await post('publish');
  assert.equal(result.state,'pending');
  assert.deepEqual(await post('submission/'+body.nonce),result);
  assert.deepEqual(await post('publish'),result);
  assert.equal(db.prepare('SELECT count(*) n FROM conversations WHERE parent=?').get(parent).n,1);
  await request('/community/action',{method:'POST',token,clientIp,body:{kind:'delete',target:result.id,enabled:true}});
});

test('community paging, compact responses and viewer-specific visibility',async()=>{
  const add=db.prepare("INSERT INTO users(display_name) VALUES (?)");
  const a=add.run('测试作者').lastInsertRowid,b=add.run('测试听众').lastInsertRowid;
  const token=jwt.sign({role:'user',userId:b},userKey);
  db.prepare("INSERT INTO auth_identities(user_id,provider,provider_subject) VALUES(?,'phone',?)").run(b,randomUUID());
  const row=db.prepare("INSERT INTO conversations(user_id,text,topic) VALUES(?, '动态',?)");
  const ids=db.transaction(()=>Array.from({length:135},(_,i)=>row.run(a,'本地话题'+i%3).lastInsertRowid))();
  const list=(mode,value=0,cursor=0)=>request('/community/list/'+mode+'/'+value+'/'+cursor,{token});
  const act=(kind,target,enabled=true)=>request('/community/action',{method:'POST',token,body:{kind,target,enabled}});
  const last=ids.at(-1);
  await act('follow',a);
  await act('save',last);
  for(const kind of ['like','repost']){
    assert.equal((await act(kind,last)).count,1);
    assert.equal((await act(kind,last)).count,1);
    assert.equal((await act(kind,last,false)).count,0);
  }
  const first=await list('following');
  assert.equal(first.items.at(-1).id,ids.at(-30));
  assert.ok(Number.isSafeInteger(first.next));
  assert.equal(first.items[0].saved,true);
  assert.equal(first.items[0].following,true);
  assert.deepEqual(first.topics.slice(0,3),['本地话题2','本地话题1','本地话题0']);
  assert.equal((await list('following',0,first.next)).items[0].id,ids.at(-31));
  assert.equal((await list('topics')).items.length,0);
  assert.equal((await list('saved')).items[0].id,last);
  const mark = db.prepare("INSERT INTO community_actions VALUES(?,?,?)");
  mark.run(b,'save',ids[0]);
  assert.equal((await list('saved')).items[0].id,ids[0]);
  mark.run(b,'repost',last);
  mark.run(b,'repost',ids[0]);
  assert.equal((await list('shares',b)).items[0].id,ids[0]);
  db.prepare("DELETE FROM community_actions WHERE user_id=? AND kind='repost'").run(b);
  const other=row.run(b,'其他话题').lastInsertRowid;
  db.prepare("UPDATE conversations SET quote=? WHERE id=?").run(last,other);
  db.prepare("INSERT INTO conversations(user_id,parent,text) VALUES (?,?,'回复')").run(a,other);
  const item=async()=> (await list('item',other)).items[0];
  assert.equal((await item()).comments,1);
  assert.ok((await item()).excerpt);
  await act('block',a);
  assert.equal((await item()).comments,0);
  assert.equal((await item()).excerpt,null);
  assert.equal((await list('comments',other)).items.length,0);
  assert.equal((await list('saved')).items.length,0);
  assert.equal((await list('topics')).topics.includes('本地话题0'),false);
  db.prepare('INSERT INTO writers VALUES (?)').run(b);
  const post=await request('/studio/posts',{method:'POST',token,body:{title:'新稿',summary:'介绍',body:'正文'}});
  const studio=await request('/studio/posts',{token});
  assert.equal(studio.posts[0].id,post.id);
  assert.ok(!('body' in studio.posts[0]));
  assert.equal((await request('/studio/posts/'+post.id,{token})).post.body,'正文');
  const users=await request('/moderation?scope=users&q='+b,{token:admin});
  assert.equal(users.users[0].id,b);
  assert.equal(users.posts,undefined);
});

test('admin device list is private, reauthentication and remote logout work', async () => {
  const bcrypt = (await import('bcryptjs')).default;
  const password = randomUUID();
  db.prepare("INSERT INTO admin_users(username, display_name, password_hash, status) VALUES(?,?,?,'active')")
    .run('devices','test',bcrypt.hashSync(password,4));
  const login = () => request('/login',{method:'POST',body:{username:'devices',password}});
  const {token} = await login();
  const other = await login();
  const rows = await request('/admin/sessions',{token});
  assert.equal(rows.length,2);
  assert.ok(!rows[0].sid);
  db.prepare('UPDATE login_sessions SET confirmed=0 WHERE id=?').run(rows.find(r=>r.current).id);
  const action={token,method:'POST',body:{id:rows.find(r=>!r.current).id}};
  await request('/admin/sessions/revoke',{...action,status:428});
  await request('/accounts',{token,method:'POST',body:{},status:428});
  await request('/session/confirm',{token,method:'POST',body:{password}});
  await request('/admin/sessions/revoke',action);
  await request('/me',{token:other.token,status:401});
  await request('/session/logout',{token,method:'POST'});
  await request('/me',{token,status:401});
});

test('claims require approval, scope writes by identity and revoke immediately', async () => {
  const userId=Number(db.prepare("INSERT INTO users(display_name) VALUES ('音乐人')").run().lastInsertRowid);
  const token=jwt.sign({role:'user',userId},userKey);
  const post=(body,status=200)=>request('/account/claims',{method:'POST',body,token,status});
  const manage=(body,status=200)=>request('/account/management',{method:'POST',body,token,status});
  const grant=(body,status=200)=>request('/admin/claims',{method:'POST',body,token:admin,status});
  const venue=db.prepare("SELECT id FROM venues WHERE venue_id='school-bar'").get().id;
  const band=db.prepare("SELECT id FROM bands WHERE band_id='hedgehog'").get().id;
  const claim={kind:'venue',target:venue,action:'apply',proof:'经纪人核实'};
  const {id}=await post(claim);
  await post(claim,409);
  await request('/admin/claims',{token,status:403});
  const path='/account/management/venue/'+venue+'/0';
  await request(path,{token,status:403});
  await grant({action:'reject',id,reason:'请提供证明'});
  assert.equal((await request('/account/claims',{token})).requests[0].reason,'请提供证明');
  const pending=await post(claim);
  await grant({action:'approve',id:pending.id,userId:1});
  await grant({action:'approve',id:pending.id},409);
  const profile=await request('/community/person/'+userId);
  assert.equal(profile.identities[0].kind,'venue');
  assert.ok(!JSON.stringify(profile).includes(claim.proof));
  const {version}=await request(path,{token});
  const edit={kind:'venue',target:venue,version,action:'edit',values:{intro:'场地新简介'}};
  await manage(edit);
  await manage(edit,409);
  await manage({...edit,kind:'band',target:band},403);
  await grant({userId,action:'unbind',kind:'venue',target:venue});
  await manage(edit,403);
  await grant({userId,action:'bind',kind:'band',target:band});
  const current=await request('/account/management/band/'+band+'/0',{token});
  await manage({kind:'band',target:band,action:'edit',version:current.version,values:{intro:'新乐队介绍',label_account_id:222}});
  assert.equal(db.prepare("SELECT intro FROM bands WHERE id=?").get(band).intro,'新乐队介绍');
  await post({action:'leave',kind:'band',target:band});
  const target=db.prepare("INSERT INTO accounts(account_type,username,display_name,password_hash) VALUES('label','newtest','新厂牌','fixture')").run().lastInsertRowid;
  const owner={kind:'label',target};
  await grant({...owner,userId,action:'bind'});
  await manage({...owner,action:'edit',band},403);
  const created=await manage({...owner,action:'create',values:{name_zh:'新乐队',genre:'Indie Rock',province_id:'Beijing',city_id:'Beijing',intro:'测试',label_account_id:1}});
  assert.equal(db.prepare("SELECT label_account_id FROM bands WHERE id=?").get(created.id).label_account_id,target);
  const event=await manage({...owner,action:'event',values:{venue,title:'小演出',start:'2027-01-01T20:00',description:'现场',acts:[created.id],is_active:true}});
  assert.deepEqual(db.prepare("SELECT label_account_id,organizer,is_active FROM featured_events WHERE id=?").get(event.id),{label_account_id:target,organizer:'新厂牌',is_active:0});
  const dashboard=await request('/account/claims',{token});
  assert.ok(dashboard.events.some(e=>e.id===event.id && e.labelId===target));
  assert.ok(dashboard.members.some(m=>m.id===userId && m.labelId===target));
  const read='/account/management/label/'+target+'/events/'+event.id;
  const loaded=await request(read,{token});
  assert.equal(loaded.values.stops[0].start,'2027-01-01T20:00:00+08:00');
  await request(read,{token:viewer,status:403});
  const write={...owner,action:'editEvent',version:loaded.version,values:loaded.values};
  write.values.stops[0].tickets=[{label:'新票务',url:'https://example.org/tickets'}];
  write.values.stops[0].price='早鸟票 80';
  write.values.poster='invalid';
  await manage(write,400);
  write.values.poster='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  write.values.title='演出新标题';
  await manage(write);
  await manage(write,409);
  const fresh=(await request(read,{token})).values;
  assert.equal(fresh.title,'演出新标题');
  assert.ok(existsSync(uploads+'/'+fresh.image.split('/').at(-1)));
  assert.deepEqual(fresh.stops,write.values.stops);
  assert.equal(db.prepare("SELECT ticket_url FROM featured_events WHERE id=?").get(event.id).ticket_url,'https://example.org/tickets');
  const changed=await request(read,{token});
  changed.values.stops[0].tickets=[];
  await manage({...owner,action:'editEvent',...changed});
  assert.equal(db.prepare("SELECT ticket_url FROM featured_events WHERE id=?").get(event.id).ticket_url,'');
  await manage({...write,values:{...write.values,eventId:999999}},403);
  db.prepare("UPDATE accounts SET status='disabled' WHERE id=?").run(target);
  await manage({...owner,action:'edit',band:created.id},403);
  assert.ok(db.prepare("SELECT 1 FROM listener_affiliations WHERE user_id=? AND kind='label' AND target=?").get(userId,target));
  await request('/accounts/'+target,{token:admin,method:'DELETE',status:409});
  db.prepare("UPDATE accounts SET status='active' WHERE id=?").run(target);
  const review=(await request('/admin/claims',{token:admin})).pending.find(r=>r.userId===userId && r.target===target);
  assert.ok(review);
  await manage({...owner,action:'edit',band:created.id},403);
  await grant({action:'approve',id:review.id});
  assert.ok((await request('/account/signatures',{token})).some(r=>r.id===target && r.kind==='label'));
});

test('personal accounts require explicit staff verification; revocation and logout invalidate elevated sessions', async () => {
  const bcrypt = (await import('bcryptjs')).default;
  const password=randomUUID(), staffPassword=randomUUID();
  const post=(path,token,body,status=200)=>request(path,{token,body,status,method:'POST'});
  const register=username=>post('/auth/password/register',null,{username,password},201);
  const first=await register('firstAdmin'), second=await register('secondAdmin');
  db.prepare("INSERT INTO admin_users(username,display_name,password_hash) VALUES(?,?,?)")
    .run('operator','operator',bcrypt.hashSync(staffPassword,4));
  const link={action:'link',username:'operator',password:staffPassword};
  const platform='/account/platform';
  await post(platform,first.token,{...link,password},403);
  await post(platform,first.token,link);
  await post(platform,second.token,link,409);
  assert.equal((await request('/account/me',{token:first.token})).user.isPlatformAdmin,true);
  await request('/admin/claims',{token:first.token,status:403});
  const {token}=await post(platform,first.token,{action:'enter',password:staffPassword});
  const update=(action,actor=token,status=200)=>post('/admin/platform',actor,{action,userId:second.user.id},status);
  await update('grant');
  const enter=()=>post(platform,second.token,{action:'enter',password});
  const delegated=await enter();
  const canWrite = async () => (await request('/me',{token:delegated.token})).user.canWriteArticle;
  assert.equal(await canWrite(),false);
  db.prepare('INSERT INTO writers(user_id) VALUES(?)').run(second.user.id);
  assert.equal(await canWrite(),true);
  db.prepare('DELETE FROM writers WHERE user_id=?').run(second.user.id);
  assert.equal(await canWrite(),false);
  await request('/admin/claims',{token:delegated.token});
  await update('revoke',delegated.token,403);
  await update('revoke');
  await request('/me',{token:delegated.token,status:401});
  await update('grant');
  await request('/me',{token:delegated.token,status:401});
  const fresh=await enter();
  await post('/session/logout',second.token,{});
  await request('/me',{token:fresh.token,status:401});
  await post('/admin/platform',token,{action:'revoke',userId:first.user.id});
  await request('/me',{token,status:401});
  assert.equal((await request('/account/me',{token:first.token})).user.isPlatformAdmin,false);
});

test('member-only labels retain their organization and cannot sign in with old credentials',async()=>{
  const password=randomUUID();
  const body={username:'legacyorg',account_type:'label',display_name:'共享厂牌'};
  const {id}=await request('/accounts',{token:admin,method:'POST',body:{...body,password}});
  const login=status=>request('/login',{method:'POST',body:{username:body.username,password},status});
  const original=await login(200);
  await request('/accounts/'+id,{token:admin,method:'PUT',body:{...body,membersOnly:true}});
  await login(401);
  await request('/me',{token:original.token,status:401});
  assert.equal((await request('/accounts',{token:admin})).find(row=>row.id===id).membersOnly,true);
});

test('a members-only label can be managed by two listeners independently', async () => {
  const {id}=await request('/accounts',{token:admin,method:'POST',body:{
    username:'orgwithoutpassword',display_name:'独立厂牌',account_type:'label',membersOnly:true,
  }});
  const users=['成员甲','成员乙'].map(name=>db.prepare('INSERT INTO users(display_name) VALUES(?)').run(name).lastInsertRowid);
  const manage=(userId,action)=>request('/admin/claims',{token:admin,method:'POST',body:{userId,action,kind:'label',target:id}});
  const members=async()=> (await request('/accounts',{token:admin})).find(row=>row.id===id).members.map(m=>m.id).sort();
  for(const user of users)await manage(user,'bind');
  assert.deepEqual(await members(),[...users].sort());
  await manage(users[0],'unbind');
  assert.deepEqual(await members(),[users[1]]);
  const token=jwt.sign({role:'user',userId:users[1]},userKey);
  const state=await request('/account/claims',{token});
  assert.equal(state.bound[0].managed,1);
  assert.equal(state.platformAdmin,false);
  assert.equal((await request('/admin/app-users?q='+users[1],{token:admin})).users.find(u=>u.id===users[1]).organizations,'独立厂牌');
});

test('member activity and single-use, revocable admin recovery', async () => {
  const post=(url,token,body,status=200)=>request(url,{method:'POST',token,body,status});
  const username='memberRecovery';
  const {user,token}=await post('/auth/password/register',null,{username,password:randomUUID()},201);
  for(const source of ['ios','web','ios'])await post('/metrics/view',token,{source,device:randomUUID()});
  db.prepare("UPDATE users SET display_name='听众' WHERE id=?").run(user.id);
  const [row]=(await request('/admin/app-users?q=memberRecovery',{token:admin})).users;
  assert.deepEqual(row.activity,{days:1,ios:2,web:1});
  assert.ok(row.lastSeen>0);
  assert.equal(row.password_hash,undefined);
  const issue=(action='issue',status=200)=>post('/admin/password-reset',admin,{userId:user.id,action},status);
  const password=randomUUID();
  const reset=(code,status=400)=>post('/auth/password/reset',null,{code,password},status);
  await post('/admin/password-reset',token,{userId:user.id,action:'issue'},403);
  const a=await issue();
  await issue('cancel');
  await reset(a.code);
  const b=await issue(),c=await issue();
  await reset(b.code);
  await reset(c.code,200);
  await reset(c.code);
  await request('/account/me',{token,status:401});
  await post('/auth/password/login',null,{username,password});
  const d=await issue();
  db.prepare('INSERT INTO platform_roles(user_id) VALUES(?)').run(user.id);
  await issue('issue',403);
  await reset(d.code);
});

test('admin directory keeps visibility, management and pending review scope independent', async () => {
  const create = db.prepare('INSERT INTO users(display_name) VALUES (?)');
  const userId = create.run('身份管理测试').lastInsertRowid;
  const other = create.run('其他申请人').lastInsertRowid;
  const org = db.prepare("SELECT kind,id target,name FROM identity_directory WHERE kind='band' LIMIT 1").get();
  const change = action => request('/admin/claims', {method:'POST', token:admin, body:{userId, action, ...org}});
  const detail = () => request('/admin/claims?user='+userId, {token:admin});
  const filter = role => request('/admin/app-users?q=%23'+userId+'&filter='+role, {token:admin});
  await change('display');
  await change('hide');
  await change('bind');
  assert.equal((await filter('manager')).total, 1);
  const result = await request('/admin/app-users?q='+encodeURIComponent(org.name), {token:admin});
  assert.ok(result.users.some(u => u.id === userId && u.identities[0].name === org.name));
  await change('revokeManagement');
  assert.equal((await filter('manager')).total, 0);
  const {bound} = await detail();
  assert.equal(bound.length, 1);
  assert.equal(bound[0].hidden, 1);
  assert.equal(bound[0].managed, 0);
  await change('unbind');
  assert.equal((await detail()).bound.length, 0);
  assert.equal((await filter('unbound')).total, 1);
  for (const id of [userId, other]) {
    db.prepare("INSERT INTO identity_requests(user_id,kind,target,proof,state) VALUES(?,?,?,'测试','pending')").run(id,org.kind,org.target);
  }
  assert.deepEqual((await detail()).pending.map(r => r.userId), [userId]);
  await request('/admin/claims?user=invalid', {token:admin,status:400});
});

test('batch grants cover several bands, labels and venues atomically',async()=>{
  const userId=db.prepare("INSERT INTO users(display_name) VALUES ('多重身份')").run().lastInsertRowid;
  const items=['band','venue','label'].flatMap(kind=>db.prepare('SELECT kind,id target FROM identity_directory WHERE kind=? LIMIT 2').all(kind));
  assert.ok(items.length>=4);
  const grant=(items,status=200)=>request('/admin/claims',{method:'POST',token:admin,body:{userId,action:'bindMany',items},status});
  const list=async()=> (await request('/admin/claims?user='+userId,{token:admin})).bound.filter(i=>i.managed);
  await grant([...items,{kind:'venue',target:-42}],400);
  assert.equal((await list()).length,0);
  await grant(items.slice(0,1));
  await grant(items);
  assert.equal((await list()).length,items.length);
  await request('/admin/claims',{method:'POST',token:admin,body:{userId,action:'unbind',...items[0]}});
  assert.equal((await list()).length,items.length-1);
});

test('only approved members can sign posts, separate organization feeds and follows',async()=>{
  const id=db.prepare("INSERT INTO users(display_name) VALUES ('署名测试')").run().lastInsertRowid;
  const token=jwt.sign({role:'user',userId:id},userKey);
  db.prepare("INSERT INTO auth_identities(user_id,provider,provider_subject) VALUES(?,'phone',?)").run(id,randomUUID());
  const org=db.prepare("SELECT * FROM identity_directory WHERE kind='band' LIMIT 1").get();
  const path='/community/organizations/band/'+org.id;
  const post=(path,body,status=200,actor=token)=>request(path,{token:actor,body,status,method:'POST'});
  const publish=status=>post('/community/publish',{text:'新歌',identity:{...org,name:'谎报'},nonce:randomUUID()},status);
  await publish(403);
  const bind=action=>post('/admin/claims',{userId:id,action,kind:'band',target:org.id},200,admin);
  await bind('bind');
  db.prepare('INSERT INTO hidden_affiliations VALUES(?,?,?)').run(id,'band',org.id);
  assert.equal((await request('/community/person/'+id,{token})).identities.length,0);
  assert.equal((await request('/account/signatures',{token}))[0].id,org.id);
  db.prepare('DELETE FROM hidden_affiliations WHERE user_id=?').run(id);
  assert.equal((await request('/community/person/'+id,{token})).identities.length,1);
  assert.equal((await request('/account/signatures',{token}))[0].name,org.name);
  const {id:item}=await publish(200);
  const list=async(mode,value,actor)=>(await request('/community/list/'+mode+'/'+value+'/0',{token:actor})).items;
  const row=(await list('orgband',org.id))[0];
  assert.equal(row.id,item);
  assert.equal(row.userId,null);
  assert.equal(row.author,org.name);
  assert.equal((await list('originals',id)).length,0);
  await post(path,{following:true});
  assert.equal((await request(path,{token})).following,1);
  const follows = '/community/people/follows/'+id;
  assert.equal((await request('/community/person/'+id,{token})).follows,1);
  assert.equal((await request(follows,{token})).items.length,0);
  const mixed = await request(follows+'?includeOrganizations=1',{token});
  assert.deepEqual(mixed.items.map(x=>[x.kind,x.id,x.name]),[['band',org.id,org.name]]);
  assert.equal(mixed.hasMore,false);
  const stats=(await request('/admin/app-users?q='+id,{token:admin})).users.find(u=>u.id===id);
  assert.equal(stats.followedOrgs,1);
  assert.equal(stats.followedPeople,0);
  assert.equal((await list('following',0,token))[0].id,item);
  await post(path,{following:false});
  assert.equal((await request('/community/person/'+id,{token})).follows,0);
  assert.equal((await list('following',0,token)).length,0);
  await post('/moderation',{kind:'grant',id},200,admin);
  const article=await post('/studio/posts',{title:'现场笔记',summary:'演出',body:'<p>正文</p>',identity:org,status:'published'});
  const approve=status=>post('/moderation',{kind:'approve',id:article.id,version:'1'},status,admin);
  await bind('unbind');
  await publish(403);
  await approve(403);
  await bind('bind');
  await approve(200);
  const entry=(await list('orgband',org.id))[0];
  assert.ok(entry.article);
  assert.equal(entry.author,org.name);
  assert.equal(entry.userId,null);
});

test('draft revisions leave the permalink live and linked articles archive safely', async()=>{
  const call=(path,method,body,status=200)=>request(path,{token:admin,method,body,status});
  const item={contentType:'article',title:'Published',slug:'permalink',body:'Old',status:'published'};
  const {id}=await call('/admin/posts','POST',item,201);
  const path='/admin/posts/'+id;
  const current=async()=> (await request(path,{token:admin})).post;
  const old=await current();
  const next={...item,body:'<b>New</b><script>unsafe</script>',status:'draft',expectedUpdatedAt:old.updatedAt};
  assert.equal((await call('/admin/posts/preview','POST',next)).body,'<b>New</b>');
  await call(path,'PUT',next);
  await call(path,'PUT',next,409);
  const revision=await current();
  assert.equal(revision.hasDraft,true);
  assert.equal(revision.body,'<b>New</b>');
  const published=(await request('/posts/permalink')).post;
  assert.equal(published.body,'Old');
  assert.ok(published.conversationId);
  db.prepare("INSERT INTO conversations(parent,text) VALUES(?,'reply')").run(published.conversationId);
  db.prepare("INSERT INTO conversations(quote,text) VALUES(?,'quote')").run(published.conversationId);
  assert.ok((await call(path,'DELETE',{expectedUpdatedAt:revision.updatedAt})).archived);
  await request('/posts/permalink',{status:404});
  db.prepare("UPDATE conversations SET state='removed',reason='reported' WHERE article=?").run(id);
  await call(path,'PUT',{...await current(),status:'published'});
  assert.equal(db.prepare('SELECT state FROM conversations WHERE article=?').get(id).state,'public');
  assert.equal((await request('/posts/permalink')).post.body,'<b>New</b>');
  assert.equal((await current()).hasDraft,undefined);
  await call('/admin/posts','POST',{status:'draft',body:'No title yet'},201);
});

test('a block hides personal articles across read paths while signed work survives operator deletion',async()=>{
  const author=db.prepare('INSERT INTO users(display_name) VALUES(?)').run(randomUUID()).lastInsertRowid;
  const token=jwt.sign({role:'user',userId:author},userKey);
  const publish=slug=>{
    const id=db.prepare("INSERT INTO posts(slug,content_type,status,title) VALUES(?,'article','published',?)").run(slug,slug).lastInsertRowid;
    const item=db.prepare('UPDATE conversations SET user_id=? WHERE article=? RETURNING id').get(author,id).id;
    return {id,item};
  };
  const personal=publish('personal-story'), signed=publish('signed-story');
  db.prepare("INSERT INTO org_signatures VALUES(?,'label',1,'Fixture')").run(signed.item);
  const thread=db.prepare("INSERT INTO conversations(user_id,text) VALUES(?,'label post')").run(author).lastInsertRowid;
  db.prepare("INSERT INTO org_signatures VALUES(?,'label',1,'Fixture')").run(thread);
  db.prepare('INSERT INTO user_saved_posts(user_id,post_id) VALUES(1,?)').run(personal.id);
  db.prepare("INSERT INTO community_actions VALUES(1,'block',?)").run(author);
  await request('/posts/personal-story',{token:viewer,status:404});
  assert.equal((await request('/directory/search?q=personal-story',{token:viewer})).posts.length,0);
  await request('/posts/signed-story',{token:viewer});
  for (const path of ['/feed?type=article','/account/bookmarks','/directory/search?q=personal-story&scope=articles'])
    assert.ok(!(await request(path,{token:viewer})).posts.some(x=>x.id===personal.id));
  await request('/account/bookmarks/'+personal.id,{method:'POST',token:viewer,status:404});
  await request('/account',{method:'DELETE',token});
  await request('/posts/personal-story',{status:404});
  await request('/posts/signed-story',{});
  assert.equal(db.prepare('SELECT state FROM conversations WHERE id=?').get(thread).state,'public');
});

test('directory references stay intact and stale per-field changes require reconciliation',async()=>{
  const band=db.prepare("SELECT * FROM bands WHERE band_id='hedgehog'").get();
  const venue=db.prepare("SELECT * FROM venues WHERE venue_id='school-bar'").get();
  await writeEvent('',{...concert,slug:'protected-directory-keys'});
  for (const [name,key,row] of [['bands','band_id',band],['venues','venue_id',venue]]) {
    const path='/'+name+'/'+row.id;
    const update=(body,status=200)=>request(path,{method:'PUT',token:admin,body,status});
    await update({...row,[key]:'renamed'},409);
    await request(path,{method:'DELETE',token:admin,status:409});
    db.prepare('UPDATE '+name+' SET intro=? WHERE id=?').run('Member edit',row.id);
    const result=await update({name:'Admin name',expectedFields:{name:row.name}});
    assert.equal(result.record.intro,'Member edit');
    await update({intro:'Stale edit',expectedFields:{intro:row.intro}},409);
  }
});

test('successful logins release failure limits and activity outlasts session cleanup',async()=>{
  const password=randomUUID(),username='venueShared';
  const {user,token}=await request('/auth/password/register',{body:{username,password},method:'POST',status:201});
  await request('/session/logout',{token,method:'POST'});
  db.prepare("DELETE FROM login_sessions WHERE principal=?").run('user:'+user.id);
  assert.ok((await request('/admin/app-users?q='+username,{token:admin})).users[0].lastSeen>0);
  const login=(username,password,status=200)=>request('/auth/password/login',{body:{username,password},method:'POST',status});
  // Keep the 11 successful attempts inexpensive in the disposable fixture.
  const bcrypt=(await import('bcryptjs')).default;
  db.prepare("UPDATE password_credentials SET password_hash=? WHERE user_id=?").run(bcrypt.hashSync(password,4),user.id);
  for(let i=0;i<11;i++) await login(username,password);
  for(let i=0;i<6;i++) await login('invalidCredential',password,401);
  assert.ok((await login('invalidCredential',password,429)).retryAfter>0);
  await login(username,password);
});

test('a recent phone session can set an initial password without changing identity, profile or admin grants',async()=>{
  const id=db.prepare("INSERT INTO users(display_name) VALUES('手机测试员')").run().lastInsertRowid;
  db.prepare("INSERT INTO auth_identities(user_id,provider,provider_subject) VALUES(?,'phone',?)").run(id,randomUUID());
  const first=jwt.sign({role:'user',userId:id,device:1},userKey);
  const second=jwt.sign({role:'user',userId:id,device:2},userKey);
  const credentials={username:'MyPhoneUser',password:randomUUID()};
  const create=(token,status)=>request('/auth/credentials',{token,method:'POST',body:{...credentials,displayName:'Do not rename'},status});
  assert.equal((await request('/account/me',{token:first})).user.username,null);
  db.prepare("UPDATE login_sessions SET confirmed=0 WHERE principal=?").run('user:'+id);
  await create(first,428);
  const result=await create(second,201);
  assert.equal(result.token,second);
  assert.equal(result.user.id,id);
  assert.equal(result.user.username,'myphoneuser');
  assert.equal(result.user.displayName,'手机测试员');
  assert.ok(result.user.hasPhoneIdentity && !result.user.isPlatformAdmin);
  await request('/admin/claims',{token:second,status:403});
  await request('/account/me',{token:first,status:401});
  await create(second,409);
  const {user,token}=await request('/auth/password/login',{method:'POST',body:credentials});
  assert.equal(user.id,id);
  assert.ok(!(await request('/map-submissions/mine',{token})).items.length);
  await request('/account',{method:'DELETE',token});
  await request('/account/me',{token:second,status:401});
  await request('/auth/password/login',{method:'POST',body:credentials,status:401});
  assert.equal(db.prepare("SELECT 1 FROM auth_identities WHERE user_id=?").get(id),undefined);
  assert.equal(db.prepare("SELECT 1 FROM password_credentials WHERE user_id=?").get(id),undefined);
});

test('archive search reaches old articles and ordinary releases, respecting blocks and publication status',async()=>{
  const term='beyondfeedxyz';
  const insert=db.prepare("INSERT INTO posts(slug,title,status,content_type) VALUES(?,?,?,'article')");
  for(let i=1;i<=22;i++) insert.run(term+i,term+i,i===22?'draft':'published');
  const band=db.prepare('SELECT id FROM bands LIMIT 1').get().id;
  db.prepare("INSERT INTO releases(band_id,slug,title,kind,status) VALUES(?,?,?,'ep','published'),(?,?,?,'ep','archived')")
    .run(band,term,term,band,term+'hidden',term+'hidden');
  const page=await request('/directory/search?q='+term);
  assert.equal(page.posts.length,20);
  assert.deepEqual(page.releases.map(r=>r.title),[term]);
  const next=await request('/directory/search?q='+term+'&offset='+page.next);
  assert.deepEqual(next.posts.map(p=>p.slug),[term+'1']);
  assert.equal(next.next,null);
  assert.equal((await request('/directory/search?q='+term+'&scope=records')).posts.length,0);
  assert.equal((await request('/directory/search?q='+term+'&scope=articles')).releases.length,0);
});

test('article opens count separately on each platform and the same signed-in reader counts once',async()=>{
  const id=Number(db.prepare("INSERT INTO users(display_name) VALUES('指标读者')").run().lastInsertRowid);
  const token=jwt.sign({role:'user',userId:id},userKey);
  const today=async source=>(await request('/admin/metrics?source='+source,{token:admin})).days[0];
  const before=await today('all');
  for(const source of ['ios','web']) {
    const base=await today(source);
    const device=randomUUID();
    for(let n=0;n<3;n++){
      if(source==='web')await request('/metrics/view',{method:'POST',token,body:{device,source}});
      await request('/metrics/view',{method:'POST',token,body:{device,source,event:'article'}});
    }
    const now=await today(source);
    assert.equal(now.reads,(base.reads||0)+3);
    assert.equal(now.pv,(base.pv||0)+3);
    assert.equal(now.users,(base.users||0)+1);
  }
  assert.equal((await today('all')).users,(before.users||0)+1);
});
test('owner migration keeps original password and closes shared logins', async()=>{
  const {migrate}=await import('./migrate-members.mjs');
  const bcrypt=(await import('bcryptjs')).default;
  const password=randomUUID();
  db.exec("DELETE FROM platform_roles WHERE admin_id IS NOT NULL; UPDATE admin_users SET status='disabled'; UPDATE accounts SET status='inactive'");
  db.prepare("UPDATE admin_users SET status='active',display_name='Catbeer Admin',password_hash=? WHERE username='admin'").run(bcrypt.hashSync(password,4));
  assert.equal(migrate(db),'Personal owner verified');
  assert.equal(migrate(db),'Already migrated');
  const post=(path,body,token,status=200)=>request(path,{token,body,status,method:'POST'});
  const {token,user}=await post('/auth/password/login',{username:'admin',password});
  assert.equal(user.displayName,'Catbeer Admin');
  assert.equal(user.isPlatformAdmin,true);
  const staff=await post('/account/platform',{action:'enter',password},token);
  await request('/admin/claims',{token:staff.token});
  await post('/admin/platform',{action:'revoke',userId:user.id},staff.token,403);
  await request('/account',{method:'DELETE',token,status:403});
  await post('/login',{username:'admin',password},null,410);
  await request('/admin/claims',{token:admin,status:401});
});

test('legacy and current apps share a band follow and return authoritative counts', async () => {
  const id=db.prepare("INSERT INTO users(display_name) VALUES ('关注合并')").run().lastInsertRowid;
  const token=jwt.sign({role:'user',userId:id},userKey);
  const {id:bandId}=db.prepare('SELECT id FROM bands LIMIT 1').get();
  const org='/community/organizations/band/'+bandId, legacy='/bands/'+bandId+'/cheers';
  const initial=(await request(org,{token})).fans;
  const state=async followed=>{
    const header=await request(org,{token});
    const band=(await request('/bands',{token})).find(x=>x.id===bandId);
    assert.equal(header.following,Number(followed));
    assert.equal(header.fans,initial+Number(followed));
    assert.equal(band.viewerHasCheered,followed);
    assert.equal(band.cheerCount,header.fans);
    const account=await request('/account/cheers',{token});
    assert.deepEqual(account.bands.map(x=>x.id),followed?[bandId]:[]);
    assert.equal((await request('/community/person/'+id,{token})).follows,Number(followed));
  };
  const visibility=async visible=>{
    const list='/community/people/follows/'+id+'?includeOrganizations=1';
    assert.deepEqual((await request(list,{token})).items.map(x=>x.id),[bandId]);
    assert.equal((await request('/community/person/'+id)).follows,Number(visible));
    assert.deepEqual((await request(list)).items.map(x=>x.id),visible?[bandId]:[]);
  };
  await state(false);
  await request(legacy,{token,method:'POST',status:201});
  await state(true);
  await visibility(false);
  const update=following=>request(org,{token,body:{following},method:'POST',clientIp:'192.0.2.88'});
  assert.deepEqual(await update(true),{ok:true,following:true,fans:initial+1});
  await state(true);
  await update(false);
  await state(false);
  await update(true);
  await visibility(true);
  await request(legacy,{token,method:'DELETE'});
  await state(false);
});
