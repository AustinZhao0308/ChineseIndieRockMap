import assert from 'node:assert/strict';
import test from 'node:test';
import { detectCatalogPlatform, musicPlatforms, socialPlatforms, orderBandLinks, readCatalogLinks } from '../src/lib/releases.ts';
import { changedMapKeys, mapEntrySnapshot, submissionLinks, validateSubmission } from '../src/lib/mapSubmissions.ts';

const hosts = {
  netease: 'music.163.com', qq: 'c6.y.qq.com', spotify: 'open.spotify.com', apple: 'music.apple.com',
  kugou: 'www.kugou.com', kuwo: 'www.kuwo.cn', qishui: 'qishui.douyin.com', migu: 'music.migu.cn',
  bandcamp: 'demo.bandcamp.com', streetvoice: 'streetvoice.com', soundcloud: 'on.soundcloud.com',
  youtubeMusic: 'music.youtube.com', tidal: 'listen.tidal.com', amazon: 'music.amazon.co.jp',
  deezer: 'deezer.com', audiomack: 'audiomack.com', xiaohongshu: 'xhslink.com',
  bilibili: 'space.bilibili.com', douyin: 'v.douyin.com', instagram: 'www.instagram.com',
  threads: 'www.threads.com', weibo: 'weibo.com', youtube: 'youtube.com', tiktok: 'www.tiktok.com',
  x: 'x.com', facebook: 'www.facebook.com',
};
const link = platform => ({ platform, label: '', url: 'https://' + hosts[platform] + '/artist' });

test('shared artist editor detects music and social profiles in share text', () => {
  const platforms = [...musicPlatforms, ...socialPlatforms];
  assert.deepEqual(new Set(platforms), new Set(Object.keys(hosts)));
  const links = platforms.map(link);
  const messages = links.map(row => ({ ...row, url: '复制这段文字 ' + row.url + '，查看主页' }));
  assert.deepEqual(messages.map(m => detectCatalogPlatform(m.url)), platforms);
  assert.deepEqual(readCatalogLinks(messages, true), links);
  assert.equal(detectCatalogPlatform('https://threads.net/@demo'), 'threads');
  assert.equal(detectCatalogPlatform('https://b23.tv/abc'), 'bilibili');
  assert.equal(detectCatalogPlatform('https://artist.example.com/'), 'website');
});

test('admin and submission links enforce domain, label, duplicates and artist-only rules', () => {
  for (const rows of [
    [{ ...link('instagram'), platform: 'threads' }],
    [{ ...link('douyin'), url: 'https://douyin.com.example.org/' }],
    [{ ...link('qq'), url: 'https://user@music.example.com/' }],
    [link('threads'), link('threads')],
    [link('netease'), { ...link('netease'), url: 'https://music.163.com/artist?id=1' }],
    [{ ...link('weibo'), platform: 'other' }],
    Array(31).fill(link('spotify')),
    [{ platform: 'player', url: '/player-sites/demo/' }],
  ]) assert.throws(() => readCatalogLinks(rows, true));
  assert.equal(readCatalogLinks([{ platform: 'player', url: '/player-sites/demo/' }], false)[0].platform, 'player');
});

test('unchanged legacy links never block a bio edit or get lost in a link-only correction', () => {
  const row = { province_id: 'sh', city_id: 'sh', genre: 'Indie Rock', name_zh: '示例', intro: '简介',
    netease_url: '历史分享文案 https://music.163.com/artist?id=123', xiaohongshu_url: '旧格式' };
  const links = submissionLinks(row, [link('spotify')]);
  const original = mapEntrySnapshot('band', { ...row, links });
  const edit = patch => validateSubmission('band', { ...original, ...patch }, [], original);
  assert.deepEqual(changedMapKeys('band', edit({ intro: '新简介' }), original), ['intro']);
  const updated = edit({ links: [...links, link('douyin')] });
  assert.deepEqual(changedMapKeys('band', updated, original), ['links']);
  assert.equal(updated.netease_url, row.netease_url);
  assert.equal(updated.xiaohongshu_url, row.xiaohongshu_url);
  assert.equal(edit({ links: [] }).netease_url, '');
  assert.equal(edit({ links: [] }).xiaohongshu_url, '');
});

test('public profiles and map prefer one listening link and one social link', () => {
  const rows = [link('threads'), link('instagram'), link('qishui'), link('threads')];
  assert.deepEqual(orderBandLinks(rows).ordered.map(l => l.platform), ['qishui', 'threads', 'instagram']);
  assert.deepEqual(orderBandLinks([...rows, link('netease'), link('xiaohongshu')]).ordered.slice(0, 2).map(l => l.platform), ['netease', 'xiaohongshu']);
});
