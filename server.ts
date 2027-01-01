import { communityBodyLimit } from "./src/lib/communityImages";
import {caps} from './server/caps';
import {passwordReset} from './server/passwordReset';
import {accountAccess} from './server/access';
import {createSessions} from './server/sessions';
import { bandTags, searchableGenres } from './src/genres/catalog';
import {metrics} from './server/metrics';
import { selectedGenres } from "./src/genres/selection";
import { mapShareUrl, siteOrigin } from "./src/lib/shareUrl";
import compression from "compression";
import { mapThumbnails } from "./server/mapThumbnails";
import express from 'express';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import { createServer as createViteServer } from 'vite';
import { createHash, createPublicKey, randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { phoneAuth, aliyunSMS } from "./server/phoneAuth";
import { claims } from './server/claims';
import { bandFans, viewerFollowsBand, setOrganizationFollow } from './server/organizationFollows';
import { community, followedOrganizations } from './server/community';
import sanitizeHtml from 'sanitize-html';
import {
  changedMapKeys, fieldsFor, isLegacyLink, isSubmissionKind, mapEntrySnapshot, sameSubmissionLinks,
  submissionLinks, validateSubmission, type Region, type SubmissionKind,
} from './src/lib/mapSubmissions';

import { collectUploadFiles, measureProjectStorage } from './server/assetFiles';
import { createPublicDirectory } from './server/publicDirectory';
import { createEventCatalog, parseJsonArray } from './server/eventCatalog';
import { catalogMetadata, extraBandLinks, registerReleaseCatalog, replaceExtraBandLinks, saveBandHub } from './server/releaseCatalog';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const DEFAULT_ADMIN_PASSWORD_HASH = '$2b$10$xVBmUPJph0jgqqkqnLIt8e.4EhwN4NYUj1wqEazquAsPWtEazLvDO';
const DEFAULT_JWT_SECRET = 'super_secret_jwt_key_for_indie_rock_map';
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_DISPLAY_NAME = process.env.ADMIN_DISPLAY_NAME || 'Catbeer Admin';
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || DEFAULT_ADMIN_PASSWORD_HASH;
const JWT_SECRET = process.env.JWT_SECRET || (IS_PRODUCTION ? '' : DEFAULT_JWT_SECRET);
const USER_JWT_SECRET = process.env.USER_JWT_SECRET || (IS_PRODUCTION ? '' : JWT_SECRET);
const APPLE_CLIENT_ID = process.env.APPLE_CLIENT_ID || '';

const productionConfigurationErrors = () => {
  if (!IS_PRODUCTION) return [];

  const errors: string[] = [];
  if (!JWT_SECRET || JWT_SECRET === DEFAULT_JWT_SECRET || JWT_SECRET.length < 32) {
    errors.push('JWT_SECRET must be a unique production secret of at least 32 characters.');
  }
  if (!USER_JWT_SECRET || USER_JWT_SECRET === JWT_SECRET || USER_JWT_SECRET.length < 32) {
    errors.push('USER_JWT_SECRET must be a separate production secret of at least 32 characters.');
  }
  if (!APPLE_CLIENT_ID) errors.push('APPLE_CLIENT_ID is required for Sign in with Apple.');
  if (ADMIN_PASSWORD_HASH === DEFAULT_ADMIN_PASSWORD_HASH) {
    errors.push('ADMIN_PASSWORD_HASH must not use the development fallback hash.');
  }
  return errors;
};

const productionErrors = productionConfigurationErrors();
if (productionErrors.length) {
  throw new Error(`Invalid production configuration:\n- ${productionErrors.join('\n- ')}`);
}

type RateLimitEntry = { count: number; resetAt: number };
const rateLimit = (maxRequests: number, windowMs: number,
  failureScope?: (req: express.Request) => string, perUser = false): express.RequestHandler => {
  const requests = new Map<string, RateLimitEntry>();
  let nextSweepAt = 0;

  return (req, res, next) => {
    const now = Date.now();
    if (now >= nextSweepAt) {
      for (const [ip, entry] of requests) {
        if (entry.resetAt <= now) requests.delete(ip);
      }
      nextSweepAt = now + windowMs;
    }
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = perUser ? ((req as any).appUser ? 'listener:' + (req as any).appUser.userId : 'staff:' + (req as any).user?.username) :
      failureScope ? ip + '/' + failureScope(req) : ip;
    const existing = requests.get(key);
    const entry = !existing || existing.resetAt <= now
      ? { count: 0, resetAt: now + windowMs }
      : existing;

    entry.count += 1;
    requests.set(key, entry);
    if (entry.count > maxRequests) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader('Retry-After', retryAfter);
      return res.status(429).json({ error: 'Too many requests. Please try again later.', retryAfter });
    }
    if (failureScope) res.once('finish', () => {
      // Count in-flight attempts but free a slot on success, unrelated quota
      // errors or transient service failures. Nested limiters share no counters.
      if (res.statusCode < 400 || res.statusCode === 429 || res.statusCode >= 500) entry.count--;
    });
    next();
  };
};

const loginLimits = () => [
  rateLimit(120, 10 * 60 * 1000),
  rateLimit(20, 10 * 60 * 1000, req => req.path),
  rateLimit(6, 10 * 60 * 1000, req => req.path + '/' + normalizeUsername(req.body?.username).slice(0, 64))
];
const adminLoginRateLimit = loginLimits();
const appLoginRateLimit = loginLimits();
const authenticatedMutationRateLimit = rateLimit(60, 60 * 1000);

app.set('trust proxy', process.env.TRUSTED_PROXY_CIDRS || 'loopback');
app.disable('x-powered-by');
app.use((_, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
// Only compress public read-only map data and fingerprinted assets.
const compress = compression({ threshold: 1024, level: 5 });
app.use((req, res, next) => {
  if (req.method === "GET" && !req.headers.authorization &&
      (/^\/api\/(bands|venues|spots|rehearsal_rooms|events\/archive|featured_events\/active)$/.test(req.path)
        || /^\/assets\/[\w.-]+\.(js|css|svg)$/.test(req.path))) return compress(req, res, next);
  next();
});
// Lost-response recovery verifies the same payload, including compressed photos.
app.use(['/api/community/publish', '/api/community/submission/:nonce'], express.json({limit:communityBodyLimit}));
app.use('/api/account/management', express.json({limit:'512kb'}));
app.use('/api/account/avatar', express.json({limit:'280kb'}));
app.use(express.json());
app.use('/api', (req, res, next) => {
  // Anonymous responses must never be reused as a different listener's saved/liked state.
  res.vary('Authorization');
  if (req.headers.authorization) res.setHeader('Cache-Control', 'private, no-store');
  next();
});

// Ensure uploads directory exists
const uploadsDir = path.resolve(process.env.UPLOADS_DIR || 'uploads');
const albumPlayerProjectsDir = process.env.PLAYER_SITES_DIR || path.join(process.cwd(), 'album-player-projects');
const execFileAsync = promisify(execFile);
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
if (!fs.existsSync(albumPlayerProjectsDir)) {
  fs.mkdirSync(albumPlayerProjectsDir, { recursive: true });
}

// Serve uploaded files statically
app.get('/map-thumbs/:file', mapThumbnails(uploadsDir));
app.use('/uploads', express.static(uploadsDir));
app.use('/player-sites', (req, res, next) => {
  if (req.path.split('/').some(segment => segment === '.git' || segment.startsWith('.'))) {
    return res.status(404).end();
  }
  next();
}, express.static(albumPlayerProjectsDir, { dotfiles: 'deny', fallthrough: false, index: false }));

const sanitizePathSegment = (value: any, fallback: string) => {
  const segment = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return segment || fallback;
};

// Configure multer for image uploads (max 1MB)
function imageUpload(destination: multer.DiskStorageOptions['destination']) {
  return multer({
    storage: multer.diskStorage({
      destination,
      filename: (_req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
      }
    }),
    limits: { fileSize: 300 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (file.mimetype.startsWith('image/')) cb(null, true);
      else cb(new Error('Not an image! Please upload an image.'));
    }
  }).single('image');
}

const upload = imageUpload(uploadsDir);
const eventUpload = imageUpload((req, _file, cb) => {
  const slug = sanitizePathSegment(req.params.slug, 'untitled-event');
  const category = sanitizePathSegment(req.params.category, 'misc');
  const stopId = sanitizePathSegment(req.params.stopId, 'general');
  const safeCategory = ['poster', 'qr', 'recap'].includes(category) ? category : 'misc';
  const destination = path.join(uploadsDir, 'events', slug, safeCategory, safeCategory === 'recap' ? stopId : '');
  fs.mkdir(destination, { recursive: true }, error => cb(error, destination));
});

// Initialize SQLite Database
const db = new Database(process.env.DATABASE_PATH || 'bands.db');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS bands (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    province_id TEXT NOT NULL,
    province_zh TEXT NOT NULL,
    city_id TEXT NOT NULL,
    city_zh TEXT NOT NULL,
    band_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    name_zh TEXT NOT NULL,
    genre TEXT NOT NULL,
    intro TEXT NOT NULL,
    image_url TEXT,
    contact_info TEXT,
    netease_url TEXT,
    xiaohongshu_url TEXT,
    label_account_id INTEGER
  );

  CREATE TABLE IF NOT EXISTS venues (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    province_id TEXT NOT NULL,
    province_zh TEXT NOT NULL,
    city_id TEXT NOT NULL,
    city_zh TEXT NOT NULL,
    venue_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    name_zh TEXT NOT NULL,
    address TEXT NOT NULL,
    capacity INTEGER,
    intro TEXT NOT NULL,
    image_url TEXT,
    contact_info TEXT,
    ticket_url TEXT
  );

  CREATE TABLE IF NOT EXISTS map_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK(kind IN ('band', 'venue', 'room', 'spot')),
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT,
    review_note TEXT,
    published_id INTEGER,
    target_id INTEGER,
    original_payload TEXT,
    image BLOB,
    image_type TEXT
  );

  CREATE TABLE IF NOT EXISTS featured_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT UNIQUE,
    title TEXT NOT NULL,
    date_str TEXT NOT NULL,
    location TEXT NOT NULL,
    address TEXT NOT NULL,
    description TEXT NOT NULL,
    image_url TEXT,
    ticket_url TEXT,
    is_active INTEGER DEFAULT 0,
    lineup TEXT,
    organizer TEXT,
    status TEXT,
    stops TEXT,
    qr_codes TEXT,
    label_account_id INTEGER
  );

  CREATE TABLE IF NOT EXISTS rehearsal_rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    province_id TEXT NOT NULL,
    province_zh TEXT NOT NULL,
    city_id TEXT NOT NULL,
    city_zh TEXT NOT NULL,
    room_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    name_zh TEXT NOT NULL,
    address TEXT NOT NULL,
    equipment TEXT NOT NULL,
    price_info TEXT NOT NULL,
    intro TEXT NOT NULL,
    image_url TEXT,
    contact_info TEXT
  );

  CREATE TABLE IF NOT EXISTS spots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    province_id TEXT NOT NULL,
    province_zh TEXT NOT NULL,
    city_id TEXT NOT NULL,
    city_zh TEXT NOT NULL,
    spot_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    name_zh TEXT NOT NULL,
    type TEXT NOT NULL,
    address TEXT NOT NULL,
    business_hours TEXT NOT NULL,
    intro TEXT NOT NULL,
    image_url TEXT,
    contact_info TEXT,
    social_url TEXT
  );

  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_type TEXT NOT NULL CHECK(account_type IN ('artist', 'label')),
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    logo_url TEXT,
    contact_name TEXT,
    contact_info TEXT,
    linked_entity_id TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    display_name TEXT NOT NULL DEFAULT '猫啤乐迷',
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'deleted')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS auth_identities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    provider TEXT NOT NULL CHECK(provider IN ('apple', 'phone')),
    provider_subject TEXT NOT NULL,
    email TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(provider, provider_subject),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS password_credentials (
    user_id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    username_normalized TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    content_type TEXT NOT NULL CHECK(content_type IN ('event', 'article', 'note')),
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'published', 'archived')),
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    cover_image_url TEXT,
    source_name TEXT,
    external_url TEXT,
    featured_event_id INTEGER,
    city_zh TEXT,
    tags_json TEXT NOT NULL DEFAULT '[]',
    sort_order INTEGER NOT NULL DEFAULT 0,
    published_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(featured_event_id) REFERENCES featured_events(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS post_revisions (
    post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
    payload TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_saved_posts (
    user_id INTEGER NOT NULL,
    post_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(user_id, post_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(post_id) REFERENCES posts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS album_players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    artist TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    github_url TEXT NOT NULL,
    site_url TEXT NOT NULL,
    cover_image_url TEXT,
    style_label TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'published', 'archived')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_posts_feed_order ON posts(status, sort_order DESC, published_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_users_directory ON users(status, created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_identity_user_provider ON auth_identities(user_id, provider);
  CREATE INDEX IF NOT EXISTS idx_user_saved_posts_user_id ON user_saved_posts(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_album_players_public ON album_players(status, sort_order DESC, created_at DESC);
`);

// Add columns to existing tables if they don't exist (migration)
const submissionColumns = db.pragma('table_info(map_submissions)') as { name: string }[];
if (!submissionColumns.some(column => column.name === 'review_note')) {
  db.exec('ALTER TABLE map_submissions ADD COLUMN review_note TEXT');
}

try { db.exec('ALTER TABLE bands ADD COLUMN contact_info TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE bands ADD COLUMN netease_url TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE bands ADD COLUMN xiaohongshu_url TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE bands ADD COLUMN label_account_id INTEGER;'); } catch (e) {}
try { db.exec('ALTER TABLE venues ADD COLUMN ticket_url TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE featured_events ADD COLUMN lineup TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE featured_events ADD COLUMN slug TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE featured_events ADD COLUMN organizer TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE featured_events ADD COLUMN status TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE featured_events ADD COLUMN stops TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE featured_events ADD COLUMN qr_codes TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE featured_events ADD COLUMN label_account_id INTEGER;'); } catch (e) {}
try { db.exec("ALTER TABLE accounts ADD COLUMN account_type TEXT NOT NULL DEFAULT 'artist';"); } catch (e) {}
try { db.exec('ALTER TABLE accounts ADD COLUMN username TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE accounts ADD COLUMN display_name TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE accounts ADD COLUMN password_hash TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE accounts ADD COLUMN logo_url TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE accounts ADD COLUMN contact_name TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE accounts ADD COLUMN contact_info TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE accounts ADD COLUMN linked_entity_id TEXT;'); } catch (e) {}
try { db.exec("ALTER TABLE accounts ADD COLUMN status TEXT NOT NULL DEFAULT 'active';"); } catch (e) {}
try { db.exec('ALTER TABLE accounts ADD COLUMN notes TEXT;'); } catch (e) {}
try { db.exec('ALTER TABLE accounts ADD COLUMN created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP;'); } catch (e) {}
try { db.exec('ALTER TABLE accounts ADD COLUMN updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP;'); } catch (e) {}

db.transaction(() => {
  if (ADMIN_PASSWORD_HASH !== DEFAULT_ADMIN_PASSWORD_HASH) {
    db.prepare(`
      UPDATE admin_users
      SET password_hash = ?, updated_at = CURRENT_TIMESTAMP
      WHERE password_hash = ?
    `).run(ADMIN_PASSWORD_HASH, DEFAULT_ADMIN_PASSWORD_HASH);
  }
  db.prepare(`
    INSERT OR IGNORE INTO admin_users (username, display_name, password_hash, status, updated_at)
    VALUES (?, ?, ?, 'active', CURRENT_TIMESTAMP)
  `).run(ADMIN_USERNAME, ADMIN_DISPLAY_NAME, ADMIN_PASSWORD_HASH);
})();

// Seed initial data if empty
const countBands = db.prepare('SELECT COUNT(*) as count FROM bands').get() as { count: number };
if (countBands.count === 0) {
  console.log('Seeding initial band data...');
  const insert = db.prepare(`
    INSERT INTO bands (province_id, province_zh, city_id, city_zh, band_id, name, name_zh, genre, intro, image_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const initialData = [
    ['Beijing', '北京市', 'Beijing', '北京市', 'carsick-cars', 'Carsick Cars', 'Carsick Cars', 'Noise Rock / Indie Rock', '成立于2005年的北京，是地下摇滚的标志性乐队之一，以其极具破坏性和实验性的噪音吉他音墙闻名。', 'https://picsum.photos/seed/carsick/400/300?grayscale'],
    ['Beijing', '北京市', 'Beijing', '北京市', 'hedgehog', 'Hedgehog', '刺猬', 'Indie Rock / Noise Pop', '2005年成立于北京，由主唱/吉他手子健、鼓手石璐和贝斯手一帆组成。他们的音乐充满了青春的躁动与忧郁。', 'https://picsum.photos/seed/hedgehog/400/300?grayscale'],
    ['Beijing', '北京市', 'Beijing', '北京市', 'new-pants', 'New Pants', '新裤子', 'Synth-pop / Punk', '极具现场活力和创造性的偶像摇滚乐队。1996年成立，从朋克到新浪潮，始终引领独立音乐的潮流。', 'https://picsum.photos/seed/newpants/400/300?grayscale'],
    ['Beijing', '北京市', 'Beijing', '北京市', 'joyside', 'Joyside', 'Joyside', 'Punk Rock / Indie Rock', '2001年成立于北京，是极具代表性的朋克乐队之一，以其不羁的台风和浪漫的旋律著称。', 'https://picsum.photos/seed/joyside/400/300?grayscale'],
    ['Hebei', '河北省', 'Shijiazhuang', '石家庄', 'omnipotent-youth-society', 'Omnipotent Youth Society', '万能青年旅店', 'Indie Rock / Folk Rock', '来自石家庄的独立摇滚乐队，以其深沉的歌词、宏大的管乐编配和对时代变迁的深刻洞察而闻名。代表作《杀死那个石家庄人》。', 'https://picsum.photos/seed/oys/400/300?grayscale'],
    ['Hebei', '河北省', 'Shijiazhuang', '石家庄', 'click-15', 'Click#15', 'Click#15', 'Funk / R&B', '虽然主唱Ricky后来在北京发展，但他来自河北石家庄，乐队以极具律动感的Funk音乐在独立乐坛独树一帜。', 'https://picsum.photos/seed/click15/400/300?grayscale'],
    ['Shaanxi', '陕西省', "Xi'an", '西安', 'fazi', 'FAZI', '法兹', 'Post-Punk', '成立于古城西安的后朋克乐队，音乐中充满了西北的粗犷与克制，现场极具爆发力和感染力。', 'https://picsum.photos/seed/fazi/400/300?grayscale'],
    ['Shaanxi', '陕西省', "Xi'an", '西安', 'black-head', 'Black Head', '黑撒', 'Folk Rock / Rap', '用陕西方言演唱的乐队，将西安本土文化与现代摇滚、说唱结合，创造了独特的“陕派音乐”。', 'https://picsum.photos/seed/blackhead/400/300?grayscale'],
    ['Sichuan', '四川省', 'Chengdu', '成都', 'soundtoy', 'Soundtoy', '声音玩具', 'Alternative Rock', '成都独立音乐的先驱之一，音乐旋律优美，歌词充满诗意，现场演出极具艺术气息。', 'https://picsum.photos/seed/soundtoy/400/300?grayscale'],
    ['Sichuan', '四川省', 'Chengdu', '成都', 'stolen', 'Stolen', '秘密行动', 'Electronic Rock / Post-Punk', '将冷峻的电子乐与摇滚乐融合，现场视觉与听觉的双重冲击力极强，是近年来备受瞩目的乐队。', 'https://picsum.photos/seed/stolen/400/300?grayscale'],
    ['Sichuan', '四川省', 'Chengdu', '成都', 'mosaic', 'Mosaic', '马赛克', 'Indie Pop / Disco', '来自成都的独立流行乐队，音乐充满复古的Disco节拍和浪漫的合成器旋律，现场极具感染力。', 'https://picsum.photos/seed/mosaic/400/300?grayscale'],
    ['Guangdong', '广东省', 'Guangzhou', '广州', 'zhaoze', 'Zhaoze', '沼泽', 'Post-Rock', '后摇滚的代表乐队之一，创新性地将古琴融入后摇滚中，创造出独特的“古琴后摇”。', 'https://picsum.photos/seed/zhaoze/400/300?grayscale'],
    ['Guangdong', '广东省', 'Haifeng', '海丰', 'wutiaoren', 'Wutiaoren', '五条人', 'Folk Rock', '来自广东海丰的民谣摇滚乐队，用方言歌唱市井生活，音乐中充满了泥土的气息和对底层人物的关怀。', 'https://picsum.photos/seed/wutiaoren/400/300?grayscale'],
    ['Guangdong', '广东省', 'Lianping', '连平', 'jiulian', 'Jiulian Zhenren', '九连真人', 'Alternative Rock / Folk', '来自广东连平，以客家话演唱，音乐生猛直接，融合了原生态的民间元素与硬朗的摇滚乐。', 'https://picsum.photos/seed/jiulian/400/300?grayscale'],
    ['Hubei', '湖北省', 'Wuhan', '武汉', 'smzb', 'SMZB', '生命之饼', 'Punk Rock', '武汉朋克音乐的奠基者，早期朋克乐队之一，以其直白、有力的音乐表达对社会的关注。', 'https://picsum.photos/seed/smzb/400/300?grayscale'],
    ['Hubei', '湖北省', 'Wuhan', '武汉', 'hiperson', 'Hiperson', '海朋森', 'Indie Rock / Post-Punk', '来自成都，但主唱陈思江在武汉求学期间深受武汉朋克场景影响。音乐充满诗意与力量。', 'https://picsum.photos/seed/hiperson/400/300?grayscale'],
    ['Hubei', '湖北省', 'Wuhan', '武汉', 'chinese-football', 'Chinese Football', 'Chinese Football', 'Math Rock / Emo', '武汉的独立摇滚乐队，深受90年代Emo和数字摇滚影响，吉他编配精巧，情绪真挚。', 'https://picsum.photos/seed/chinesefootball/400/300?grayscale'],
    ['Taiwan', '台湾省', 'Taipei', '台北', 'no-party-for-caodong', 'No Party For Cao Dong', '草东没有派对', 'Indie Rock / Grunge', '以其丧文化的歌词和极具爆发力的编曲，迅速席卷华语乐坛，深刻反映了当代年轻人的虚无与挣扎。', 'https://picsum.photos/seed/caodong/400/300?grayscale'],
    ['Taiwan', '台湾省', 'Taipei', '台北', 'sunset-rollercoaster', 'Sunset Rollercoaster', '落日飞车', 'Synth-pop / City Pop', '充满浪漫气息的城市流行乐队，以英文创作为主，音乐中弥漫着复古与迷幻的色彩。', 'https://picsum.photos/seed/sunset/400/300?grayscale'],
    ['Taiwan', '台湾省', 'Taipei', '台北', 'decadent', 'Deca Joins', 'Deca Joins', 'Indie Rock / Dream Pop', '音乐风格慵懒、迷幻，歌词充满对生活的无奈与自嘲，深受年轻一代喜爱。', 'https://picsum.photos/seed/decajoins/400/300?grayscale'],
    ['Henan', '河南省', 'Xinxiang', '新乡', 'the-fallacy', 'The Fallacy', '疯医', 'Post-Punk', '来自“摇滚之乡”新乡的后朋克乐队，音乐阴暗、冰冷，充满张力，是中原摇滚的代表力量。', 'https://picsum.photos/seed/fallacy/400/300?grayscale'],
    ['Guangxi', '广西壮族自治区', 'Qinzhou', '钦州', 'wutiaoren-gx', 'Bands of Guangxi', '回春丹', 'Indie Rock', '来自广西钦州的独立摇滚乐队，以其极具辨识度的吉他Riff和充满地域色彩的旋律迅速走红。', 'https://picsum.photos/seed/huichundan/400/300?grayscale']
  ];

  const insertMany = db.transaction((bands) => {
    for (const band of bands) insert.run(band);
  });
  insertMany(initialData);
}

const countVenues = db.prepare('SELECT COUNT(*) as count FROM venues').get() as { count: number };
if (countVenues.count === 0) {
  console.log('Seeding initial venue data...');
  const insert = db.prepare(`
    INSERT INTO venues (province_id, province_zh, city_id, city_zh, venue_id, name, name_zh, address, capacity, intro, image_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const initialData = [
    ['Beijing', '北京市', 'Beijing', '北京市', 'school-bar', 'School Bar', 'School酒吧', '东城区五道营胡同53号院', 200, '北京朋克和独立摇滚的圣地，无数年轻乐队从这里起步。', 'https://picsum.photos/seed/schoolbar/400/300?grayscale'],
    ['Beijing', '北京市', 'Beijing', '北京市', 'yugong-yishan', 'Yugong Yishan', '愚公移山', '东城区张自忠路3-2号段祺瑞执政府旧址西院', 800, '曾经北京最具标志性的Livehouse之一，承载了无数乐迷的青春记忆。', 'https://picsum.photos/seed/yugongyishan/400/300?grayscale'],
    ['Beijing', '北京市', 'Beijing', '北京市', 'omni-space', 'Omni Space', '疆进酒·OMNI SPACE', '西城区天桥南大街9号天桥艺术中心b103', 600, '设备精良的现代化Livehouse，是国内外知名乐队巡演的重要一站。', 'https://picsum.photos/seed/omnispace/400/300?grayscale'],
    ['Hebei', '河北省', 'Shijiazhuang', '石家庄', 'hongtang', 'Hong Tang Livehouse', '红糖Livehouse', '长安区翟营大街与跃进路交叉口东行100米路北', 400, '石家庄重要的独立音乐演出场地，见证了本地摇滚乐的发展。', 'https://picsum.photos/seed/hongtang/400/300?grayscale'],
    ['Sichuan', '四川省', 'Chengdu', '成都', 'little-bar', 'Little Bar', '小酒馆 (芳沁店)', '武侯区芳沁街87号附5号', 300, '成都独立音乐的摇篮，赵雷《成都》中唱到的地方，无数乐队的起点。', 'https://picsum.photos/seed/littlebar/400/300?grayscale'],
    ['Sichuan', '四川省', 'Chengdu', '成都', 'ch8', 'CH8', 'CH8冇独空间', '成华区完美文创公园', 800, '成都新晋的大型Livehouse，拥有极佳的声场和灯光设备。', 'https://picsum.photos/seed/ch8/400/300?grayscale'],
    ['Guangdong', '广东省', 'Guangzhou', '广州', 'tu-space', 'TU Space', 'TU凸空间', '越秀区广州大道中361-365号东方花苑首层', 600, '广州老牌Livehouse，见证了南方独立音乐的繁荣与发展。', 'https://picsum.photos/seed/tuspace/400/300?grayscale'],
    ['Guangdong', '广东省', 'Guangzhou', '广州', 'mao-livehouse-gz', 'MAO Livehouse', 'MAO Livehouse (广州)', '海珠区新港东路1088号六元素体验天地一楼', 1000, '全国连锁的知名Livehouse品牌，广州店是华南地区重要的演出场地。', 'https://picsum.photos/seed/maogz/400/300?grayscale'],
    ['Hubei', '湖北省', 'Wuhan', '武汉', 'vox-livehouse', 'VOX Livehouse', 'VOX Livehouse', '洪山区鲁磨路118号国光大厦', 500, '武汉乃至全国最具传奇色彩的Livehouse之一，被誉为“武汉摇滚的黄埔军校”。', 'https://picsum.photos/seed/vox/400/300?grayscale'],
    ['Taiwan', '台湾省', 'Taipei', '台北', 'legacy-taipei', 'Legacy Taipei', 'Legacy 传 音乐展演空间', '中正区八德路一段1号华山1914创意文化园区中5A馆', 1200, '台北最具指标性的中大型Livehouse，无数台湾独立乐团在这里举办重要专场。', 'https://picsum.photos/seed/legacy/400/300?grayscale'],
    ['Taiwan', '台湾省', 'Taipei', '台北', 'the-wall', 'The Wall', 'The Wall Live House', '文山区罗斯福路四段200号B1', 600, '台湾地下音乐的重镇，孕育了无数优秀的独立乐团和音乐人。', 'https://picsum.photos/seed/thewall/400/300?grayscale']
  ];

  const insertMany = db.transaction((venues) => {
    for (const venue of venues) insert.run(venue);
  });
  insertMany(initialData);
}

const sessions = createSessions(db);
const access = accountAccess(db,sessions,JWT_SECRET);
const activeAdmin = db.prepare("SELECT 1 FROM admin_users WHERE username=? AND status='active'");
const validStaff = (user:any, token:string) => (!access.unified() || (user.role==='admin' && !!user.accessId)) && ['admin','label','artist'].includes(user.role)
  && (user.role!=='admin'||(user.accessId ? access.valid(user) : activeAdmin.get(user.username))) && sessions.valid(user,token);
// Middleware to verify JWT
const authenticateToken = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (token == null) return res.sendStatus(401);

  jwt.verify(token, JWT_SECRET, (err: any, user: any) => {
    if (err) {
      console.error('JWT Verify Error:', err.message);
      return res.status(403).json({ error: err.message });
    }
    if (!validStaff(user,token)) return res.status(401).json({error:'登录已过期'});
    (req as any).claims = user;
    const currentUser = getCurrentPublicUser(user);
    if (currentUser.role !== 'admin' && (!('status' in currentUser) || currentUser.status !== 'active')) {
      return res.status(403).json({ error: 'Account is unavailable.' });
    }
    (req as any).user = currentUser;
    next();
  });
};

type AppUserToken = {
  sid?: string;
  iat?: number;
  role: 'user';
  userId: number;
  username?: string;
  displayName?: string;
  onboarding?: boolean;
};

const getBearerToken = (req: express.Request) => {
  const value = req.headers.authorization;
  return value?.startsWith('Bearer ') ? value.slice('Bearer '.length) : null;
};

const readAppUserToken = (req: express.Request): AppUserToken | null => {
  if (!USER_JWT_SECRET) return null;
  const token = getBearerToken(req);
  if (!token) return null;

  try {
    const payload = jwt.verify(token, USER_JWT_SECRET) as AppUserToken;
    return payload.role === 'user' && sessions.valid(payload,token) ? payload : null;
  } catch {
    return null;
  }
};

const activeAppUser = db.prepare("SELECT 1 FROM users WHERE id = ? AND status = 'active'");

const optionalAppUser = (req: express.Request, _res: express.Response, next: express.NextFunction) => {
  const user = readAppUserToken(req);
  (req as any).appUser = user && activeAppUser.get(user.userId) ? user : null;
  next();
};

const requireAppUser = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (!USER_JWT_SECRET) {
    return res.status(503).json({ error: 'Catbeer user authentication is not configured.' });
  }
  const user = readAppUserToken(req);
  if (!user || user.onboarding || !activeAppUser.get(user.userId)) {
    return res.status(401).json({ error: 'Catbeer user login required.' });
  }
  (req as any).appUser = user;
  next();
};

const requireOnboardingOrAppUser = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (!USER_JWT_SECRET) {
    return res.status(503).json({ error: 'Catbeer user authentication is not configured.' });
  }
  const user = readAppUserToken(req);
  if (!user || !activeAppUser.get(user.userId)) {
    return res.status(401).json({ error: 'Catbeer user login required.' });
  }
  (req as any).appUser = user;
  next();
};

const normalizeUsername = (value: any) => String(value || '').trim().toLocaleLowerCase('zh-CN');

// User-facing nicknames double as login names. Keep the character set broad enough
// for Chinese names while excluding whitespace and punctuation that complicate login.
const validateUsername = (username: string) => /^[\p{L}\p{N}_-]{2,24}$/u.test(username);

const usernameIsReservedForMapAccount = (username: string) => Boolean(
  db.prepare('SELECT 1 FROM admin_users WHERE lower(username) = ? LIMIT 1').get(username) ||
  db.prepare('SELECT 1 FROM accounts WHERE lower(username) = ? LIMIT 1').get(username)
);

const getPublicAppUser = (userId: number) => {
  const user = db.prepare(`
    SELECT
      users.id,
      users.display_name,
      (SELECT '/api/avatars/'||version FROM user_avatars WHERE user_id=users.id) AS avatar_url,
      users.status,
      password_credentials.username,
      EXISTS(
        SELECT 1 FROM auth_identities
        WHERE auth_identities.user_id = users.id AND auth_identities.provider = 'apple'
      ) AS has_apple_identity
    FROM users
    LEFT JOIN password_credentials ON password_credentials.user_id = users.id
    WHERE users.id = ?
    LIMIT 1
  `).get(userId) as any;

  if (!user || user.status !== 'active') return null;
  const platform = access.role(userId);
  return {
    id: user.id,
    displayName: user.display_name,
    avatarUrl: user.avatar_url || null,
    username: user.username || null,
    hasAppleIdentity: Boolean(user.has_apple_identity),
    hasPhoneIdentity: !!db.prepare("SELECT 1 FROM auth_identities WHERE provider='phone' AND user_id=?").get(userId),
    isPlatformAdmin: !!platform,
    personalAdmin: platform?.admin_id === null,
    phoneEnabled: !!smsProvider,
    canWriteArticle: !!db.prepare('SELECT 1 FROM writers WHERE user_id=?').get(userId)
  };
};

const appUserSession = (userId: number, req: express.Request, onboarding = false, binding = false) => {
  if (!USER_JWT_SECRET) throw new Error('Catbeer user authentication is not configured.');
  const user = getPublicAppUser(userId);
  if (!user) throw new Error('User account is unavailable.');
  const payload: AppUserToken = {
    role: 'user',
    userId,
    displayName: user.displayName,
    username: user.username || undefined,
    onboarding
  };
  const token = binding ? getBearerToken(req) : onboarding ? jwt.sign(payload,USER_JWT_SECRET,{expiresIn:'15m'}) : sessions.issue(payload,USER_JWT_SECRET,req.get('X-Catbeer-Client')==='ios');
  return { token, needsCredentials: onboarding, user };
};

let appleJWKS: any[] | null = null;
let appleJWKSExpiresAt = 0;

let appleKeyRequest: Promise<void> | undefined;

const refreshAppleKeys = async () => {
  const response = await fetch('https://appleid.apple.com/auth/keys', { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Unable to retrieve Apple signing keys.');
  const payload = await response.json() as { keys?: any[] };
  if (!Array.isArray(payload.keys) || !payload.keys.length) throw new Error('Apple signing keys are unavailable.');
  appleJWKS = payload.keys;
  appleJWKSExpiresAt = Date.now() + 60 * 60 * 1000;
};

const getAppleKey = async (keyId: string) => {
  if (!appleJWKS || Date.now() >= appleJWKSExpiresAt) {
    appleKeyRequest ??= refreshAppleKeys().finally(() => { appleKeyRequest = undefined; });
    await appleKeyRequest;
  }
  const key = appleJWKS?.find((item) => item.kid === keyId);
  if (!key) throw new Error('Apple signing key is unavailable.');
  return createPublicKey({ key, format: 'jwk' });
};

const verifyAppleIdentityToken = async (identityToken: string) => {
  if (!APPLE_CLIENT_ID) {
    throw new Error('Sign in with Apple is not configured on this server.');
  }
  const [headerPart] = identityToken.split('.');
  if (!headerPart) throw new Error('Invalid Apple identity token.');
  const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8')) as { kid?: string };
  if (!header.kid) throw new Error('Apple identity token has no signing key.');
  const key = await getAppleKey(header.kid);
  return jwt.verify(identityToken, key, {
    algorithms: ['RS256'],
    issuer: 'https://appleid.apple.com',
    audience: APPLE_CLIENT_ID
  }) as jwt.JwtPayload;
};

const publicUserFromToken = (user: any) => ({
  role: user?.role,
  id: user?.memberId,
  personalAdmin: user?.accessId ? !access.role(user.memberId)?.admin_id && !access.owner(user.memberId) : undefined,
  username: user?.username,
  displayName: user?.displayName,
  accountId: user?.accountId,
  accountType: user?.accountType,
  logoUrl: user?.logoUrl
});

const getCurrentPublicUser = (user: any) => {
  if (user?.role === 'admin') {
    return publicUserFromToken(user);
  }

  if (user?.accountId) {
    const account = db.prepare(`
      SELECT id, account_type, username, display_name, logo_url, status
      FROM accounts
      WHERE id = ?
      LIMIT 1
    `).get(user.accountId) as any;

    if (account) {
      return {
        role: account.account_type === 'label' ? 'label' : 'artist',
        accountId: account.id,
        accountType: account.account_type,
        username: account.username,
        displayName: account.display_name,
        logoUrl: account.logo_url,
        status: account.status
      };
    }
  }

  return publicUserFromToken(user);
};

const isAdminRequest = (req: express.Request) => (req as any).user?.role === 'admin';
const isLabelRequest = (req: express.Request) => (req as any).user?.role === 'label';

const requireAdmin = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (!isAdminRequest(req)) {
    return res.status(403).json({ error: 'Admin permission required.' });
  }
  next();
};

const sendDirectory = createPublicDirectory(db);

const getLabelAccount = (labelAccountId: any) => {
  if (!labelAccountId) return null;
  return db.prepare("SELECT id, display_name, username, logo_url, status FROM accounts WHERE id = ? AND account_type = 'label'").get(labelAccountId) as any;
};

const normalizeOptionalLabelAccountId = (value: any) => {
  if (value === undefined || value === null || value === '') return null;
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Invalid label account.');
  }
  const label = getLabelAccount(id);
  if (!label) {
    throw new Error('Unknown label account.');
  }
  return id;
};

const normalizeScopedLabelAccountId = (req: express.Request, value: any) => {
  if (isAdminRequest(req)) return normalizeOptionalLabelAccountId(value);
  if (isLabelRequest(req)) {
    const accountId = Number((req as any).user.accountId);
    const requestedId = value === undefined || value === null || value === '' ? accountId : Number(value);
    if (requestedId !== accountId) {
      throw new Error('Label accounts can only manage their own label data.');
    }
    return accountId;
  }
  throw new Error('Label or admin permission required.');
};

const ensureLabelResourceAccess = (req: express.Request, table: 'bands' | 'featured_events', id: any) => {
  if (isAdminRequest(req)) return;
  if (!isLabelRequest(req)) {
    throw new Error('Label or admin permission required.');
  }

  const accountId = Number((req as any).user.accountId);
  const row = db.prepare(`SELECT label_account_id FROM ${table} WHERE id = ?`).get(id) as any;
  if (!row) {
    throw new Error('Resource not found.');
  }
  if (Number(row.label_account_id) !== accountId) {
    throw new Error('You can only edit content owned by your label.');
  }
};

const normalizeUploadUrl = (imageUrl: unknown) => {
  if (typeof imageUrl !== 'string' || !imageUrl.startsWith('/uploads/')) return '';
  try {
    const relativePath = decodeURIComponent(imageUrl.slice('/uploads/'.length).split('?')[0]);
    if (!relativePath || relativePath.includes('\\') ||
      relativePath.split('/').some(segment => !segment || segment === '.' || segment === '..')) return '';
    return `/uploads/${relativePath}`;
  } catch {
    return '';
  }
};

const addImageReference = (
  refs: Map<string, any[]>,
  imageUrl: any,
  reference: { type: string; id: number | string; title: string; field: string }
) => {
  const normalizedUrl = normalizeUploadUrl(imageUrl);
  if (!normalizedUrl) return;
  const current = refs.get(normalizedUrl) || [];
  current.push(reference);
  refs.set(normalizedUrl, current);
};

const collectImageReferences = () => {
  const refs = new Map<string, any[]>();
  const entityTables = [
    { table: 'bands', type: 'Band', titleField: 'name_zh' },
    { table: 'venues', type: 'Venue', titleField: 'name_zh' },
    { table: 'rehearsal_rooms', type: 'Rehearsal Room', titleField: 'name_zh' },
    { table: 'spots', type: 'Spot', titleField: 'name_zh' }
  ];

  entityTables.forEach(({ table, type, titleField }) => {
    const rows = db.prepare(`SELECT id, ${titleField} AS title, name, image_url FROM ${table}`).all() as any[];
    rows.forEach(row => {
      addImageReference(refs, row.image_url, {
        type,
        id: row.id,
        title: row.title || row.name || `${type} #${row.id}`,
        field: 'image_url'
      });
    });
  });

  for (const row of db.prepare(`
    SELECT id,name,image,'猫啤商店' AS type FROM cap_products
    UNION ALL SELECT id,name,image,'限定瓶盖' FROM cap_badges
    UNION ALL SELECT min(id),name,image,'兑换记录' FROM cap_orders WHERE image != '' GROUP BY image
    UNION ALL SELECT min(id),name,json_extract(show,'$.image'),'赠票场次' FROM cap_orders WHERE kind='ticket' GROUP BY json_extract(show,'$.image')
  `).all() as any[]) {
    addImageReference(refs,row.image,{type:row.type, id:row.id, title:row.name,field:'image'});
  }

  const accounts = db.prepare('SELECT id, display_name AS title, username, logo_url FROM accounts').all() as any[];
  accounts.forEach(account => {
    addImageReference(refs, account.logo_url, {
      type: 'Account Logo',
      id: account.id,
      title: account.title || account.username || `Account #${account.id}`,
      field: 'logo_url'
    });
  });

  const events = db.prepare('SELECT id, title, image_url, qr_codes, stops FROM featured_events').all() as any[];
  events.forEach(event => {
    addImageReference(refs, event.image_url, {
      type: 'Event',
      id: event.id,
      title: event.title || `Event #${event.id}`,
      field: 'image_url'
    });

    parseJsonArray(event.qr_codes).forEach((qrCode: any, index: number) => {
      addImageReference(refs, qrCode?.image_url || qrCode?.imageUrl, {
        type: 'Event QR',
        id: event.id,
        title: `${event.title || `Event #${event.id}`} · ${qrCode?.title || `QR ${index + 1}`}`,
        field: `qr_codes[${index}].image_url`
      });
    });

    parseJsonArray(event.stops).forEach((stop: any, stopIndex: number) => {
      addImageReference(refs, stop?.poster_url, {
        type:'Event Poster', id:event.id, title:event.title, field:`stops[${stopIndex}].poster_url`
      });
      parseJsonArray(stop?.recap_photos || stop?.recapPhotos).forEach((photo: any, photoIndex: number) => {
        addImageReference(refs, photo?.image_url || photo?.imageUrl, {
          type: 'Event Recap',
          id: event.id,
          title: `${event.title || `Event #${event.id}`} · ${stop?.label || `Stop ${stopIndex + 1}`} · ${photo?.title || `Photo ${photoIndex + 1}`}`,
          field: `stops[${stopIndex}].recap_photos[${photoIndex}].image_url`
        });
      });
    });
  });

  const albumPlayers = db.prepare('SELECT id, title, cover_image_url FROM album_players').all() as any[];
  albumPlayers.forEach(player => {
    addImageReference(refs, player.cover_image_url, {
      type: 'Album Player',
      id: player.id,
      title: player.title || `Album Player #${player.id}`,
      field: 'cover_image_url'
    });
  });

  const releases = db.prepare('SELECT id, title, cover_url FROM releases').all() as { id: number; title: string; cover_url: string }[];
  for (const release of releases) {
    addImageReference(refs, release.cover_url, {
      type: 'Release Cover', id: release.id, title: release.title, field: 'cover_url'
    });
  }

  const posts = db.prepare(`SELECT id, title, cover_image_url, body FROM posts
      UNION ALL SELECT post_id,json_extract(payload,'$.title'),json_extract(payload,'$.coverImageURL'),
        json_extract(payload,'$.body') FROM post_revisions`).all() as any[];
  posts.forEach(post => {
    addImageReference(refs, post.cover_image_url, {
      type: 'Post Cover',
      id: post.id,
      title: post.title || `Post #${post.id}`,
      field: 'cover_image_url'
    });

    const imagePattern = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
    for (const match of String(post.body || '').matchAll(imagePattern)) {
      addImageReference(refs, match[1], {
        type: 'Post Body',
        id: post.id,
        title: post.title || `Post #${post.id}`,
        field: 'body'
      });
    }
  });

  return refs;
};

const bandExists = db.prepare('SELECT 1 FROM bands WHERE band_id = ?');
const venueExists = db.prepare('SELECT 1 FROM venues WHERE venue_id = ?');

function validateEventReferences(lineup: any[], stops: any[]) {
  const seenBands = new Set();
  function checkBands(ids: unknown, label: string) {
    if (ids == null) return;
    if (!Array.isArray(ids)) throw new Error(`Invalid ${label} list`);
    for (const id of ids) {
      if (!seenBands.has(id) && !bandExists.get(id)) throw new Error(`Unknown ${label}: ${id}`);
      seenBands.add(id);
    }
  }
  for (const day of lineup) {
    if (!day || typeof day !== 'object') throw new Error('Invalid lineup');
    if (day.stopId && stops.filter(s => s?.id === day.stopId).length !== 1) throw new Error('Invalid lineup stop');
    checkBands(day.bandIds, 'band_id');
  }
  for (const stop of stops) {
    if (!stop?.venue_id) throw new Error(`Missing venue_id for stop: ${stop?.label || 'Unnamed stop'}`);
    if (!venueExists.get(stop.venue_id)) throw new Error(`Unknown venue_id: ${stop.venue_id}`);
    if (stop.poster_url && !/^\/uploads\/[a-zA-Z0-9_/-]+\.(?:jpe?g|png|webp)$/i.test(stop.poster_url)) throw new Error('Invalid stop poster');
    checkBands(stop.guestBandIds, 'guest band_id');
  }
}

const toPublicAccount = (account: any) => {
  return {
    id: account.id,
    membersOnly: Boolean(account.membersOnly),
    members: JSON.parse(account.members),
    pendingMembers: JSON.parse(account.pendingMembers),
    account_type: account.account_type,
    username: account.username,
    display_name: account.display_name,
    logo_url: account.logo_url,
    contact_name: account.contact_name,
    contact_info: account.contact_info,
    linked_entity_id: account.linked_entity_id,
    status: account.status,
    notes: account.notes,
    created_at: account.created_at,
    updated_at: account.updated_at
  };
};

const normalizeAccountType = (value: any) => {
  return value === 'label' ? 'label' : 'artist';
};

// Express 4 does not forward rejected async handlers to its error middleware.
const asyncRoute = (handler: (req: express.Request, res: express.Response) => Promise<unknown>): express.RequestHandler =>
  (req, res, next) => { handler(req, res).catch(next); };

const hasText = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim());

// API Routes
const requireRecent: express.RequestHandler = (req,res,next) => {
  if (!sessions.recent((req as any).claims.sid)) return res.status(428).json({error:'请再次验证管理员密码'});
  next();
};

app.post('/api/session/logout', (req,res) => {
  const token = getBearerToken(req);
  if (token) {
    for (const key of new Set([JWT_SECRET, USER_JWT_SECRET])) {
      if (!key) continue;
      try {
        const p = jwt.verify(token,key) as jwt.JwtPayload & {role:string};
        if (sessions.valid(p,token)) sessions.revoke(p.sid);
        break;
      } catch (err) { if (!(err instanceof jwt.JsonWebTokenError)) throw err; }
    }
  }
  res.json({success:true});
});
access.register(app,requireAppUser,[authenticateToken,requireAdmin,requireRecent],rateLimit(10,10*60*1000));
app.post('/api/session/confirm',authenticateToken,requireAdmin,adminLoginRateLimit,asyncRoute(async(req,res)=>{
  const p=(req as any).claims;
  const row=p.accessId ? {password_hash:access.role(p.memberId)?.hash} : db.prepare("SELECT password_hash FROM admin_users WHERE username=? AND status='active'").get(p.username) as any;
  if(!row || typeof req.body?.password!=='string' || !await bcrypt.compare(req.body.password,row.password_hash))
    return res.status(400).json({error:'管理员密码不正确'});
  sessions.confirm(p.sid);
  res.json({success:true});
}));

app.get('/api/admin/sessions',authenticateToken,requireAdmin,(req,res)=>{
  const p=(req as any).claims, now=Date.now();
  res.json(db.prepare(`SELECT id,client,created,seen,sid=? AS current FROM login_sessions
    WHERE principal=? AND revoked=0 AND expires>? AND seen+idle>? ORDER BY seen DESC`)
    .all(p.sid,sessions.principal(p),now,now));
});
app.post('/api/admin/sessions/revoke',authenticateToken,requireAdmin,requireRecent,(req,res)=>{
  const p=(req as any).claims;
  const id=req.body?.id;
  if(id!=='all' && !Number.isSafeInteger(id)) return res.sendStatus(400);
  if(id==='all') sessions.revokeAll(sessions.principal(p));
  else db.prepare("UPDATE login_sessions SET revoked=1 WHERE principal=? AND id=?")
    .run(sessions.principal(p),id);
  res.json({success:true});
});
app.post('/api/moderation', (req,res,next)=>{
  if (['grant','revoke','block','review','forget','verify','unverify'].includes(req.body?.kind))
    return authenticateToken(req,res,()=>requireAdmin(req,res,()=>requireRecent(req,res,next)));
  next();
});

app.post('/api/login', adminLoginRateLimit, asyncRoute(async (req, res) => {
  if(access.unified()) return res.status(410).json({error:'请使用个人账号登录'});
  const { username, password } = req.body;
  const normalizedUsername = String(username || '').trim();

  if (!hasText(password)) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  const adminUser = db.prepare('SELECT * FROM admin_users WHERE username = ? AND status = ?').get(normalizedUsername || ADMIN_USERNAME, 'active') as any;

  if (adminUser && await bcrypt.compare(password, adminUser.password_hash)) {
    if (!db.prepare("SELECT 1 FROM admin_users WHERE id=? AND status='active' AND password_hash=?").get(adminUser.id,adminUser.password_hash))
      return res.status(401).json({error:'请重新登录'});
    const user = {
      role: 'admin',
      username: adminUser.username,
      displayName: adminUser.display_name
    };
    const token = sessions.issue(user, JWT_SECRET);
    return res.json({ token, user });
  }

  const account = normalizedUsername
    ? db.prepare('SELECT * FROM accounts WHERE username = ? AND status = ?').get(normalizedUsername, 'active') as any
    : null;

  if (account && account.password_hash !== '!members-only' && await bcrypt.compare(password, account.password_hash)) {
    if (!db.prepare("SELECT 1 FROM accounts WHERE id=? AND status='active' AND password_hash=?").get(account.id,account.password_hash))
      return res.status(401).json({error:'请重新登录'});
    const role = account.account_type === 'label' ? 'label' : 'artist';
    const user = {
      role,
      accountId: account.id,
      accountType: account.account_type,
      username: account.username,
      displayName: account.display_name,
      logoUrl: account.logo_url
    };
    const token = sessions.issue(user, JWT_SECRET);
    return res.json({ token, user });
  }

  res.status(401).json({ error: 'Invalid username or password.' });
}));

app.get('/api/me', authenticateToken, (req, res) => {
  const user = (req as any).user;
  // Admin access and personal writing rights are independent.
  const member = user.role === 'admin' && user.id ? getPublicAppUser(user.id) : null;
  res.json({ user: member ? { ...user, canWriteArticle: member.canWriteArticle, avatarUrl: member.avatarUrl, phoneEnabled: member.phoneEnabled, hasPhoneIdentity: member.hasPhoneIdentity } : user });
});

const normalizePostTags = (value: any) => {
  const source = Array.isArray(value) ? value : parseJsonArray(value);
  return Array.from(new Set(source
    .map((tag: any) => String(tag || '').trim())
    .filter(Boolean)
    .slice(0, 8)));
};

const sanitizePostBody = (value: any) => {
  const cleaned = sanitizeHtml(String(value || ''), {
    allowedTags: ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'h2', 'h3', 'ul', 'ol', 'li', 'blockquote', 'hr', 'a', 'img', 'span', 'div'],
    allowedAttributes: {
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt'],
      span: ['style'],
      div: ['style'],
      p: ['style'],
      h2: ['style'],
      h3: ['style'],
      li: ['style'],
      blockquote: ['style']
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedStyles: {
      '*': {
        color: [/^#[0-9a-f]{3,8}$/i, /^rgb\((?:\d{1,3},\s*){2}\d{1,3}\)$/i]
      }
    },
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { href: attribs.href || '', target: '_blank', rel: 'noreferrer noopener' }
      })
    }
  });

  return cleaned.replace(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/gi, (tag, source) => normalizeUploadUrl(source) ? tag : '');
};

// The feed, detail and bookmarks all sanitize the same published HTML.
// Only reuse an exact body, never the post, visibility or a listener's state.
// Keep at most 64 recent input/output pairs of 32K characters per string.
const cleanBodies = new Map<string, string>();
const sanitizePublishedBody = (body: string) => {
  const hit = cleanBodies.get(body);
  if (hit !== undefined) return hit;
  const clean = sanitizePostBody(body);
  if (typeof body === 'string' && body.length <= 32768 && clean.length <= 32768) {
    if (cleanBodies.size >= 64) cleanBodies.delete(cleanBodies.keys().next().value!);
    cleanBodies.set(body, clean);
  }
  return clean;
};

const toPublicPost = (post: any, published = false) => {
  const tags = normalizePostTags(post.tags_json);
  return {
    id: post.id,
    conversationId: post.conversation_id ?? null,
    slug: post.slug,
    contentType: post.content_type,
    title: post.title,
    summary: post.summary,
    body: published ? sanitizePublishedBody(post.body) : sanitizePostBody(post.body),
    coverImageURL: post.cover_image_url,
    sourceName: post.source_name,
    externalURL: post.external_url,
    city: post.city_zh,
    tags,
    publishedAt: post.published_at,
    createdAt: post.created_at,
    updatedAt: post.updated_at,
    viewerHasSaved: Boolean(post.viewer_has_saved)
  };
};

const publicPosts = (posts: any[]) => {
  const events = eventsForPosts(posts);
  return posts.map(post => {
    const result = toPublicPost(post, true);
    return post.featured_event_id
      ? { ...result, event: events.get(post.featured_event_id) ?? null }
      : result;
  });
};

const readPostPayload = (body: any) => {
  const contentType = ['event', 'article', 'note'].includes(body.contentType) ? body.contentType : 'note';
  const status = ['draft', 'published', 'archived'].includes(body.status) ? body.status : 'draft';
  const title = String(body.title || '').trim();
  const cleanBody = sanitizePostBody(body.body);
  if (!title && status !== 'draft') throw new Error('请先填写标题。');
  if (!title && !String(body.summary || '').trim() && !cleanBody.replace(/<(?!img\b)[^>]+>/gi,'').trim() && !body.coverImageURL)
    throw new Error('请先填写草稿内容。');

  const rawSlug = String(body.slug || '').trim();
  const slug = sanitizePathSegment(rawSlug || title, 'post-' + randomUUID());
  const featuredEventId = body.featuredEventId ? Number(body.featuredEventId) : null;
  if (featuredEventId && !db.prepare('SELECT id FROM featured_events WHERE id = ?').get(featuredEventId)) {
    throw new Error('Linked event does not exist.');
  }

  return {
    slug,
    contentType,
    status,
    title,
    summary: String(body.summary || '').trim(),
    body: cleanBody,
    coverImageURL: String(body.coverImageURL || '').trim() || null,
    sourceName: String(body.sourceName || '').trim() || null,
    externalURL: String(body.externalURL || '').trim() || null,
    featuredEventId,
    city: String(body.city || '').trim() || null,
    tagsJSON: JSON.stringify(normalizePostTags(body.tags)),
    sortOrder: Number.isFinite(Number(body.sortOrder)) ? Number(body.sortOrder) : 0,
    publishedAt: body.publishedAt ? String(body.publishedAt) : null
  };
};

const smsProvider=USER_JWT_SECRET && Buffer.byteLength(process.env.CATBEER_PHONE_KEY||'')>=32 ? aliyunSMS(process.env):undefined;
const metric=metrics(app,db,USER_JWT_SECRET,optionalAppUser,[authenticateToken,requireAdmin],rateLimit(180,60000));
phoneAuth(app,db,{metric,provider:smsProvider,secret:process.env.CATBEER_PHONE_KEY,login:requireAppUser,session:(id,req,bind)=>appUserSession(id,req,false,bind)});
const cleanupCommunityMedia = community(app, db, {login: requireAppUser, optional: optionalAppUser, admin: [authenticateToken, requireAdmin], limit: authenticatedMutationRateLimit}, uploadsDir, readPostPayload);
const { labelSummaries, populateEvents, eventsForPosts } = createEventCatalog(db);

app.post('/api/auth/apple', appLoginRateLimit, async (req, res) => {
  if (!USER_JWT_SECRET) {
    return res.status(503).json({ error: 'Catbeer user authentication is not configured.' });
  }
  try {
    const identityToken = String(req.body?.identityToken || '');
    if (!identityToken) return res.status(400).json({ error: 'Apple identity token is required.' });

    const claims = await verifyAppleIdentityToken(identityToken);
    const appleSubject = String(claims.sub || '');
    if (!appleSubject) return res.status(400).json({ error: 'Apple identity token has no user subject.' });

    const existingIdentity = db.prepare(`
      SELECT user_id FROM auth_identities
      WHERE provider = 'apple' AND provider_subject = ?
      LIMIT 1
    `).get(appleSubject) as any;

    let userId = existingIdentity?.user_id as number | undefined;
    if (!userId) {
      const firstName = String(req.body?.givenName || '').trim();
      const familyName = String(req.body?.familyName || '').trim();
      const displayName = [familyName, firstName].filter(Boolean).join('') || '猫啤乐迷';
      const result = db.transaction(() => {
        const user = db.prepare(`
          INSERT INTO users (display_name, updated_at)
          VALUES (?, CURRENT_TIMESTAMP)
        `).run(displayName);
        db.prepare(`
          INSERT INTO auth_identities (user_id, provider, provider_subject, email, updated_at)
          VALUES (?, 'apple', ?, ?, CURRENT_TIMESTAMP)
        `).run(user.lastInsertRowid, appleSubject, claims.email ? String(claims.email) : null);
        return Number(user.lastInsertRowid);
      })();
      userId = result;
    }

    const hasCredentials = Boolean(db.prepare('SELECT 1 FROM password_credentials WHERE user_id = ?').get(userId));
    res.json(appUserSession(userId, req, !hasCredentials));
  } catch (error: any) {
    console.error('Sign in with Apple failed:', error.message);
    res.status(401).json({ error: error.message || 'Unable to sign in with Apple.' });
  }
});

function recentlySignedIn(user: AppUserToken) {
  return user.sid ? sessions.recent(user.sid) : !!user.iat && user.iat * 1000 > Date.now() - 600000;
}
app.post('/api/auth/credentials', appLoginRateLimit, requireOnboardingOrAppUser, asyncRoute(async (req, res) => {
  const appUser = (req as any).appUser as AppUserToken;
  if (!appUser.onboarding && !recentlySignedIn(appUser)) return res.status(428).json({error:'请重新登录，并在 10 分钟内设置密码'});
  const username = normalizeUsername(req.body?.username);
  const password = String(req.body?.password || '');
  const displayName = String(req.body?.displayName || '').trim();

  if (!validateUsername(username)) {
    return res.status(400).json({ error: 'Nickname must be 2-24 characters and use letters, numbers, underscores, or hyphens.' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }
  if (db.prepare('SELECT 1 FROM password_credentials WHERE user_id = ?').get(appUser.userId)) {
    return res.status(409).json({ error: 'This account already has web credentials.' });
  }

  try {
    if (usernameIsReservedForMapAccount(username)) {
      return res.status(409).json({ error: 'This nickname is already in use.' });
    }
    const passwordHash = await bcrypt.hash(password, 12);
    db.transaction(() => {
      if(!activeAppUser.get(appUser.userId)) throw new Error('账号已注销');
      if(usernameIsReservedForMapAccount(username)) throw new Error('用户名已被使用');
      db.prepare(`
        INSERT INTO password_credentials (user_id, username, username_normalized, password_hash, updated_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      `).run(appUser.userId, username, username, passwordHash);
      if (displayName && appUser.onboarding) {
        db.prepare('UPDATE users SET display_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(displayName, appUser.userId);
      }
    })();
    if (!appUser.onboarding) sessions.others(appUser);
    res.status(201).json(appUserSession(appUser.userId, req,false,!appUser.onboarding));
  } catch (error: any) {
    const message = error?.code?.startsWith('SQLITE_CONSTRAINT')
      ? 'This username is already in use.'
      : error.message || 'Unable to save credentials.';
    res.status(400).json({ error: message });
  }
}));

app.post('/api/auth/password/register', appLoginRateLimit, asyncRoute(async (req, res) => {
  if (!USER_JWT_SECRET) {
    return res.status(503).json({ error: 'Catbeer user authentication is not configured.' });
  }

  const username = normalizeUsername(req.body?.username);
  const password = String(req.body?.password || '');
  if (!validateUsername(username)) {
    return res.status(400).json({ error: 'Nickname must be 2-24 characters and use letters, numbers, underscores, or hyphens.' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }
  if (usernameIsReservedForMapAccount(username)) {
    return res.status(409).json({ error: 'This nickname is already in use.' });
  }

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const userId = db.transaction(() => {
      const user = db.prepare(`
        INSERT INTO users (display_name, updated_at)
        VALUES (?, CURRENT_TIMESTAMP)
      `).run(username);
      db.prepare(`
        INSERT INTO password_credentials (user_id, username, username_normalized, password_hash, updated_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      `).run(user.lastInsertRowid, username, username, passwordHash);
      return Number(user.lastInsertRowid);
    })();
    res.status(201).json(appUserSession(userId, req));
  } catch (error: any) {
    const message = error?.code?.startsWith('SQLITE_CONSTRAINT')
      ? 'This nickname is already in use.'
      : error.message || 'Unable to create account.';
    res.status(400).json({ error: message });
  }
}));

app.post('/api/auth/password/login', appLoginRateLimit, asyncRoute(async (req, res) => {
  if (!USER_JWT_SECRET) {
    return res.status(503).json({ error: 'Catbeer user authentication is not configured.' });
  }
  const username = normalizeUsername(req.body?.username);
  const password = String(req.body?.password || '');
  if (!username || !password) return res.status(400).json({ error: 'Username and password are required.' });

  const credential = db.prepare(`
    SELECT password_credentials.password_hash, users.id AS user_id
    FROM password_credentials
    JOIN users ON users.id = password_credentials.user_id
    WHERE password_credentials.username_normalized = ? AND users.status = 'active'
    LIMIT 1
  `).get(username) as any;

  if (!credential || !(await bcrypt.compare(password, credential.password_hash))) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  // A password change or account deletion may have completed during bcrypt.compare.
  if (!db.prepare('SELECT 1 FROM password_credentials WHERE user_id = ? AND password_hash = ?').get(credential.user_id, credential.password_hash)) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  res.json(appUserSession(credential.user_id, req));
}));

app.post('/api/auth/password/change', authenticatedMutationRateLimit, requireAppUser, asyncRoute(async (req, res) => {
  const appUser = (req as any).appUser as AppUserToken;
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });

  const credential = db.prepare('SELECT password_hash FROM password_credentials WHERE user_id = ?').get(appUser.userId) as any;
  if (!credential || !(await bcrypt.compare(currentPassword, credential.password_hash))) {
    return res.status(401).json({ error: 'Current password is incorrect.' });
  }
  const hash = await bcrypt.hash(newPassword, 12);
  const result = db.prepare(`
    UPDATE password_credentials SET password_hash = ?, updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ? AND password_hash = ?
  `).run(hash, appUser.userId, credential.password_hash);
  if (!result.changes) return res.status(409).json({ error: 'Credentials changed. Please sign in again.' });
  sessions.others((req as any).appUser);
  res.json({ success: true });
}));

app.get('/api/account/me', requireAppUser, (req, res) => {
  const appUser = (req as any).appUser as AppUserToken;
  res.json({ user: getPublicAppUser(appUser.userId) });
});

app.post('/api/auth/apple/bind', authenticatedMutationRateLimit, requireAppUser, async (req, res) => {
  const appUser = (req as any).appUser as AppUserToken;
  try {
    const identityToken = String(req.body?.identityToken || '');
    if (!identityToken) return res.status(400).json({ error: 'Apple identity token is required.' });

    const claims = await verifyAppleIdentityToken(identityToken);
    const appleSubject = String(claims.sub || '');
    if (!appleSubject) return res.status(400).json({ error: 'Apple identity token has no user subject.' });

    const existing = db.prepare(`
      SELECT user_id FROM auth_identities
      WHERE provider = 'apple' AND provider_subject = ?
      LIMIT 1
    `).get(appleSubject) as any;
    if (existing && existing.user_id !== appUser.userId) {
      return res.status(409).json({ error: 'This Apple account is already linked to another Catbeer account.' });
    }
    if (!existing) {
      db.prepare(`
        INSERT INTO auth_identities (user_id, provider, provider_subject, email, updated_at)
        VALUES (?, 'apple', ?, ?, CURRENT_TIMESTAMP)
      `).run(appUser.userId, appleSubject, claims.email ? String(claims.email) : null);
    }
    res.json({ user: getPublicAppUser(appUser.userId) });
  } catch (error: any) {
    console.error('Apple account binding failed:', error.message);
    res.status(401).json({ error: error.message || 'Unable to bind Apple account.' });
  }
});

app.delete('/api/account', requireAppUser, (req, res) => {
  if (!recentlySignedIn((req as any).appUser)) return res.status(428).json({error:'请重新登录，并在 10 分钟内完成注销'});
  if(access.owner((req as any).appUser.userId)) return res.status(403).json({error:'请先移交平台管理权'});
  const appUser = (req as any).appUser as AppUserToken;
  db.transaction(() => {
    capShop.closeAccount(appUser.userId);
    db.prepare('DELETE FROM map_receipts WHERE owner=?').run(appUser.userId);
    sessions.revokeAll(sessions.principal(appUser));
    db.prepare('DELETE FROM identity_requests WHERE user_id=?').run(appUser.userId);
    db.prepare('DELETE FROM listener_affiliations WHERE user_id=?').run(appUser.userId);
    db.prepare('DELETE FROM listener_shows WHERE user_id=?').run(appUser.userId);
    db.prepare('DELETE FROM listener_stops WHERE user_id=?').run(appUser.userId);
    db.prepare('DELETE FROM listener_profiles WHERE user_id=?').run(appUser.userId);
    db.prepare('DELETE FROM inbox WHERE recipient=? OR actor=?').run(appUser.userId,appUser.userId);
    db.prepare('DELETE FROM user_avatars WHERE user_id=?').run(appUser.userId);
    db.prepare('DELETE FROM writers WHERE user_id=?').run(appUser.userId);
    db.prepare('DELETE FROM manuscripts WHERE user_id=?').run(appUser.userId);
    db.prepare("DELETE FROM user_activity WHERE principal='user:'||?").run(appUser.userId);
    // Leave the operator id on signed work for audit. It belongs to the
    // organisation and must still be available to its other managers.
    db.prepare(`UPDATE posts SET status='archived',updated_at=CURRENT_TIMESTAMP
      WHERE id IN (SELECT article FROM conversations WHERE user_id=? AND article IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM org_signatures WHERE item=conversations.id))`).run(appUser.userId);
    db.prepare(`UPDATE conversations SET state='removed' WHERE user_id=?
      AND NOT EXISTS(SELECT 1 FROM org_signatures WHERE item=conversations.id)`).run(appUser.userId);
    db.prepare("DELETE FROM community_actions WHERE user_id=? OR (target=? AND kind IN ('block','follow'))").run(appUser.userId,appUser.userId);
    db.prepare('DELETE FROM org_follows WHERE user_id=?').run(appUser.userId);
    db.prepare('DELETE FROM user_saved_posts WHERE user_id = ?').run(appUser.userId);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='band_cheers'").get())
      db.prepare('DELETE FROM band_cheers WHERE user_id = ?').run(appUser.userId);
    db.prepare('DELETE FROM password_credentials WHERE user_id = ?').run(appUser.userId);
    db.prepare('DELETE FROM auth_identities WHERE user_id = ?').run(appUser.userId);
    db.prepare("UPDATE users SET status = 'deleted', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(appUser.userId);
  })();
  cleanupCommunityMedia();
  res.json({ success: true });
});

const visiblePost = `posts.status = 'published'
  AND (posts.published_at IS NULL OR datetime(posts.published_at) <= CURRENT_TIMESTAMP)
  AND (posts.content_type <> 'article' OR EXISTS(
    SELECT 1 FROM public_threads t WHERE t.article=posts.id AND NOT EXISTS(
      SELECT 1 FROM community_actions a WHERE a.kind='block' AND
      ((a.user_id=t.user_id AND a.target=?) OR (a.user_id=? AND a.target=t.user_id)))))`;

// Search beyond the discovery feed, applying the same audience rules as /api/posts.
app.get('/api/directory/search', optionalAppUser, rateLimit(120,60000), (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 80);
  const scope = String(req.query.scope || 'all');
  const offset = Math.min(10000, Math.max(0, Math.trunc(Number(req.query.offset) || 0)));
  const me = (req as any).appUser?.userId || -1;
  if (!q && scope !== 'records') return res.json({posts:[], releases:[], next:null});
  const posts = scope === 'records' ? [] : db.prepare(`
    SELECT posts.*, (SELECT id FROM conversations WHERE article=posts.id) conversation_id,
      EXISTS(SELECT 1 FROM user_saved_posts WHERE user_id=? AND post_id=posts.id) viewer_has_saved
    FROM posts WHERE ${visiblePost}
      AND instr(lower(title||' '||summary||' '||coalesce(source_name,'')||' '||coalesce(tags_json,'')),lower(?))>0
    ORDER BY published_at DESC, id DESC LIMIT 21 OFFSET ?
  `).all(me,me,me,q,offset) as any[];
  const releases = scope === 'articles' ? [] : db.prepare(`
    SELECT r.*,coalesce(nullif(b.name_zh,''),b.name) AS artist FROM releases r JOIN bands b ON b.id=r.band_id
    WHERE r.status='published' AND instr(lower(r.title||' '||coalesce(b.name_zh,'')||' '||coalesce(b.name,'')),lower(?))>0
    ORDER BY r.release_date DESC, r.id DESC LIMIT 21 OFFSET ?
  `).all(q,offset);
  res.set('Cache-Control','private, no-store').json({ posts:publicPosts(posts.slice(0,20)), releases:releases.slice(0,20),
    next: Math.max(posts.length,releases.length)>20 ? offset+20 : null });
});

app.get('/api/feed', optionalAppUser, (req, res) => {
  const appUser = (req as any).appUser as AppUserToken | null;
  const contentType = ['event', 'article', 'note'].includes(String(req.query.type || '')) ? String(req.query.type) : null;
  const limit = Math.max(1, Math.min(50, Math.trunc(Number(req.query.limit) || 20)));
  const posts = db.prepare(`
    SELECT posts.*, (SELECT id FROM conversations WHERE article=posts.id) conversation_id, EXISTS(
      SELECT 1 FROM user_saved_posts
      WHERE user_saved_posts.user_id = ? AND user_saved_posts.post_id = posts.id
    ) AS viewer_has_saved
    FROM posts
    WHERE ${visiblePost}
      AND (? IS NULL OR posts.content_type = ?)
    ORDER BY posts.sort_order DESC, posts.published_at DESC, posts.id DESC
    LIMIT ?
  `).all(appUser?.userId || -1, appUser?.userId || -1, appUser?.userId || -1, contentType, contentType, limit) as any[];
  res.json({ posts: publicPosts(posts) });
});

app.get('/api/posts/:slugOrId', optionalAppUser, (req, res) => {
  const appUser = (req as any).appUser as AppUserToken | null;
  const post = db.prepare(`
    SELECT posts.*, (SELECT id FROM conversations WHERE article=posts.id) conversation_id, EXISTS(
      SELECT 1 FROM user_saved_posts
      WHERE user_saved_posts.user_id = ? AND user_saved_posts.post_id = posts.id
    ) AS viewer_has_saved
    FROM posts
    WHERE ${visiblePost}
      AND (posts.slug = ? OR posts.id = ?)
    LIMIT 1
  `).get(appUser?.userId || -1, appUser?.userId || -1, appUser?.userId || -1, req.params.slugOrId, req.params.slugOrId) as any;
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  res.json({ post: publicPosts([post])[0] });
});

app.get('/api/account/bookmarks', requireAppUser, (req, res) => {
  const appUser = (req as any).appUser as AppUserToken;
  const posts = db.prepare(`
    SELECT posts.*, (SELECT id FROM conversations WHERE article=posts.id) conversation_id, 1 AS viewer_has_saved
    FROM user_saved_posts
    JOIN posts ON posts.id = user_saved_posts.post_id
    WHERE user_saved_posts.user_id = ? AND ${visiblePost}
    ORDER BY user_saved_posts.created_at DESC, posts.id DESC
  `).all(appUser.userId, appUser.userId, appUser.userId) as any[];
  res.json({ posts: publicPosts(posts) });
});

app.post('/api/account/bookmarks/:postId', requireAppUser, (req, res) => {
  const appUser = (req as any).appUser as AppUserToken;
  const post = db.prepare(`SELECT id FROM posts WHERE id = ? AND ${visiblePost}`).get(req.params.postId, appUser.userId, appUser.userId) as any;
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  db.prepare('INSERT OR IGNORE INTO user_saved_posts (user_id, post_id) VALUES (?, ?)').run(appUser.userId, post.id);
  res.status(201).json({ saved: true });
});

app.delete('/api/account/bookmarks/:postId', requireAppUser, (req, res) => {
  const appUser = (req as any).appUser as AppUserToken;
  db.prepare('DELETE FROM user_saved_posts WHERE user_id = ? AND post_id = ?').run(appUser.userId, req.params.postId);
  res.json({ saved: false });
});

app.get('/api/account/cheers', requireAppUser, (req, res) => {
  const appUser = (req as any).appUser as AppUserToken;
  const bands = db.prepare(`
    SELECT bands.id, bands.band_id, bands.name, bands.name_zh, bands.city_zh, bands.image_url,
      ${bandFans} AS cheer_count
    FROM org_follows f JOIN bands ON bands.id=f.target
    WHERE f.user_id=? AND f.kind='band'
    ORDER BY f.created_at DESC, f.rowid DESC
  `).all(appUser.userId) as any[];
  res.json({
    bands: bands.map(band => ({
      id: band.id,
      bandID: band.band_id,
      name: band.name,
      nameZh: band.name_zh,
      cityZh: band.city_zh,
      imageURL: band.image_url,
      cheerCount: Number(band.cheer_count || 0)
    }))
  });
});

// A preview renders the current unsaved editor buffer, using exactly the same
// HTML allow-list as publication. It must not overwrite a draft or its version.
const previewBody: express.RequestHandler = (req, res) => {
  res.set('Cache-Control', 'private, no-store').json({body: sanitizePostBody(req.body?.body)});
};
app.post('/api/admin/posts/preview', authenticateToken, requireAdmin, previewBody);
app.post('/api/studio/posts/preview', requireAppUser, authenticatedMutationRateLimit, previewBody);

app.get('/api/admin/posts', authenticateToken, requireAdmin, (_req, res) => {
  const posts = db.prepare('SELECT *, EXISTS(SELECT 1 FROM post_revisions WHERE post_id=posts.id) hasDraft FROM posts ORDER BY updated_at DESC, id DESC').all() as any[];
  res.json({ posts: posts.map(post => ({ ...toPublicPost(post), hasDraft: Boolean(post.hasDraft), status: post.status, sortOrder: post.sort_order, featuredEventId: post.featured_event_id })) });
});

app.get('/api/admin/posts/:id', authenticateToken, requireAdmin, (req, res) => {
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id) as any;
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  const revision = db.prepare('SELECT payload FROM post_revisions WHERE post_id=?').get(post.id) as {payload:string}|undefined;
  res.json({ post: { ...toPublicPost(post), status: post.status, sortOrder: post.sort_order, featuredEventId: post.featured_event_id,
    ...(revision && { ...JSON.parse(revision.payload), hasDraft:true, liveStatus:post.status }) } });
});

app.post('/api/admin/posts', authenticateToken, requireAdmin, (req, res) => {
  try {
    const post = readPostPayload(req.body);
    const publishedAt = post.status === 'published' ? (post.publishedAt || new Date().toISOString()) : post.publishedAt;
    const result = db.prepare(`
      INSERT INTO posts (slug, content_type, status, title, summary, body, cover_image_url, source_name, external_url, featured_event_id, city_zh, tags_json, sort_order, published_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(post.slug, post.contentType, post.status, post.title, post.summary, post.body, post.coverImageURL, post.sourceName, post.externalURL, post.featuredEventId, post.city, post.tagsJSON, post.sortOrder, publishedAt);
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (error: any) {
    res.status(400).json({ error: error.message || 'Unable to create post.' });
  }
});

// Keep the existing column and accept clients without a precondition. Two saves
// in the same second must still yield different versions for the next editor.
const postUpdateTime = `CASE WHEN strftime('%Y-%m-%d %H:%M:%f', 'now') > updated_at
  THEN strftime('%Y-%m-%d %H:%M:%f', 'now')
  ELSE coalesce(strftime('%Y-%m-%d %H:%M:%f', updated_at, '+0.001 seconds'), CURRENT_TIMESTAMP) END`;

const postConflict = { error: '这篇内容已在别处更新。请先保留当前修改，刷新后再核对。' };

// Archiving from the content library and community moderation use the same
// transaction as the state change. A signed article keeps its original author.
db.exec(`CREATE TRIGGER IF NOT EXISTS archive_manuscript AFTER UPDATE OF status ON posts
  WHEN NEW.status='archived' AND OLD.status!='archived' BEGIN
    UPDATE manuscripts SET state='archived',version=version+1 WHERE post_id=NEW.id AND state!='archived';
  END;`);

app.patch('/api/admin/posts/:id', authenticateToken, requireAdmin, (req, res) => {
  if (req.body?.status !== 'archived') return res.status(400).json({ error: 'Only archiving is supported.' });
  const version = req.body.expectedUpdatedAt ?? null;
  const result = db.prepare(`
    UPDATE posts SET status = 'archived', updated_at = ${postUpdateTime}
    WHERE id = ? AND (? IS NULL OR updated_at = ?) RETURNING updated_at
  `).get(req.params.id, version, version) as { updated_at: string } | undefined;
  if (!result) {
    if (!db.prepare('SELECT id FROM posts WHERE id = ?').get(req.params.id)) return res.status(404).json({ error: 'Post not found.' });
    return res.status(409).json(postConflict);
  }
  res.json({ success: true, updatedAt: result.updated_at });
});

app.put('/api/admin/posts/:id', authenticateToken, requireAdmin, (req, res) => {
  try {
    const post = readPostPayload(req.body);
    const saved = db.transaction(() => {
      const existing = db.prepare('SELECT id, status, published_at, updated_at FROM posts WHERE id = ?').get(req.params.id) as any;
      if (!existing) return null;
      if (req.body.expectedUpdatedAt != null && req.body.expectedUpdatedAt !== existing.updated_at) return false;
      const payload = JSON.stringify({ ...post, tags: JSON.parse(post.tagsJSON) });
      // Preserve the public row, its permalink, discussion and saved links.
      if (post.status === 'draft' && existing.status !== 'draft') {
        db.prepare(`INSERT INTO post_revisions(post_id,payload) VALUES(?,?)
          ON CONFLICT(post_id) DO UPDATE SET payload=excluded.payload`).run(existing.id,payload);
        const result = db.prepare(`UPDATE posts SET updated_at=${postUpdateTime} WHERE id=? RETURNING updated_at`)
          .get(existing.id) as { updated_at: string };
        return {success:true,updatedAt:result.updated_at,liveStatus:existing.status};
      }
      const publishedAt = post.status === 'published' ? (post.publishedAt || existing.published_at || new Date().toISOString()) : post.publishedAt;
      const result = db.prepare(`
        UPDATE posts SET slug = ?, content_type = ?, status = ?, title = ?, summary = ?, body = ?, cover_image_url = ?, source_name = ?, external_url = ?, featured_event_id = ?, city_zh = ?, tags_json = ?, sort_order = ?, published_at = ?, updated_at = ${postUpdateTime}
        WHERE id = ? RETURNING updated_at
      `).get(post.slug, post.contentType, post.status, post.title, post.summary, post.body, post.coverImageURL, post.sourceName, post.externalURL, post.featuredEventId, post.city, post.tagsJSON, post.sortOrder, publishedAt, existing.id) as {updated_at:string};
      if (post.status === 'published') {
        db.prepare('DELETE FROM post_revisions WHERE post_id=?').run(existing.id);
        db.prepare("UPDATE conversations SET state='public',reason='' WHERE article=? AND state!='public'").run(existing.id);
        db.prepare(`UPDATE manuscripts SET state='published',reason='',version=version+1,
          payload=json_set(?,'$.identity',json_extract(payload,'$.identity')) WHERE post_id=?`).run(payload,existing.id);
      }
      return {success:true,updatedAt:result.updated_at,publishedAt};
    }).immediate();
    if (saved === null) return res.status(404).json({error:'Post not found.'});
    if (!saved) return res.status(409).json(postConflict);
    res.json(saved);
  } catch (error: any) {
    res.status(400).json({ error: error.message || 'Unable to update post.' });
  }
});

app.delete('/api/admin/posts/:id', authenticateToken, requireAdmin, (req, res) => {
  const post = db.prepare('SELECT cover_image_url, body, updated_at FROM posts WHERE id = ?').get(req.params.id) as any;
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  const imageUrls = new Set<string>();
  const coverImage = normalizeUploadUrl(post.cover_image_url);
  if (coverImage) imageUrls.add(coverImage);
  const imagePattern = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  for (const match of String(post.body || '').matchAll(imagePattern)) {
    const imageUrl = normalizeUploadUrl(match[1]);
    if (imageUrl) imageUrls.add(imageUrl);
  }
  const deleted = db.transaction(() => {
    const current = db.prepare('SELECT updated_at FROM posts WHERE id = ?').get(req.params.id) as { updated_at: string } | undefined;
    if (!current || current.updated_at !== post.updated_at ||
        (req.body?.expectedUpdatedAt != null && post.updated_at !== req.body.expectedUpdatedAt)) return false;
    // Do not break reply/quote foreign keys or sever the author's manuscript.
    const linked = db.prepare(`SELECT 1 FROM conversations a WHERE a.article=? AND (
      EXISTS(SELECT 1 FROM conversations c WHERE c.parent=a.id OR c.quote=a.id)
      OR EXISTS(SELECT 1 FROM manuscripts WHERE post_id=a.article)
      OR EXISTS(SELECT 1 FROM org_signatures WHERE item=a.id))`).get(req.params.id);
    if (linked) {
      db.prepare(`UPDATE posts SET status='archived',updated_at=${postUpdateTime} WHERE id=?`).run(req.params.id);
      return 'archived';
    }
    db.prepare('DELETE FROM user_saved_posts WHERE post_id = ?').run(req.params.id);
    db.prepare('DELETE FROM posts WHERE id = ?').run(req.params.id);
    return true;
  }).immediate();
  if (!deleted) return res.status(409).json(postConflict);
  if (deleted === 'archived') return res.json({success:true,archived:true});
  const remainingReferences = collectImageReferences();
  imageUrls.forEach(imageUrl => {
    deleteLocalImage(imageUrl, remainingReferences);
  });
  res.json({ success: true });
});

app.get('/api/labels/:username/archive', (req, res) => {
  try {
    const label = db.prepare(`
      SELECT id, username, display_name, logo_url, status, created_at
      FROM accounts
      WHERE username = ? AND account_type = 'label' AND status = 'active'
      LIMIT 1
    `).get(req.params.username) as any;

    if (!label) {
      return res.status(404).json({ error: 'Label not found' });
    }

    const events = populateEvents(db.prepare(`
      SELECT *
      FROM featured_events
      WHERE label_account_id = ?
      ORDER BY id DESC
    `).all(label.id) as any[]);

    res.json({ label, events });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

const archiveRows = db.prepare('SELECT * FROM featured_events ORDER BY id DESC');
app.get('/api/events/archive', (req, res) => {
  try {
    sendDirectory('events', req, res, () => ({ events: populateEvents(archiveRows.all() as any[]) }));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

const mapRegions: Region[] = JSON.parse(fs.readFileSync(new URL('./public/provincecity.json', import.meta.url), 'utf8'))['地区'];
claims(app, db, mapRegions, requireAppUser, [authenticateToken, requireAdmin], requireRecent, rateLimit(30, 60 * 1000, undefined, true), uploadsDir, submissionImageType);

passwordReset(app,db,sessions,[authenticateToken,requireAdmin,requireRecent,rateLimit(20,600000)],rateLimit(10,600000));
const capShop = caps(app,db,{login:requireAppUser,optional:optionalAppUser,admin:[authenticateToken,requireAdmin],
  recent:requireRecent,limit:rateLimit(40,60000,undefined,true)});
setInterval(() => {
  try { capShop.refresh(); } catch { console.error("Shop refresh failed; will retry"); }
},60000).unref();

const adminAppUsersPageSize = 50;
const listAdminAppUsers = db.prepare(`
  WITH page AS MATERIALIZED (
    SELECT users.id, count(*) OVER() AS total
  FROM users
  WHERE users.status = 'active'
    AND CASE @filter
      WHEN 'admin' THEN EXISTS(SELECT 1 FROM platform_owners WHERE user_id=users.id) OR EXISTS(SELECT 1 FROM active_platform_roles WHERE user_id=users.id)
      WHEN 'writer' THEN EXISTS(SELECT 1 FROM writers WHERE user_id=users.id)
      WHEN 'manager' THEN EXISTS(SELECT 1 FROM community_managers m WHERE m.user_id=users.id)
      WHEN 'unbound' THEN NOT EXISTS(SELECT 1 FROM listener_affiliations f JOIN identity_directory d ON d.kind=f.kind AND d.id=f.target WHERE f.user_id=users.id)
      ELSE 1 END
    AND CASE WHEN @exact>0 THEN users.id=@exact ELSE (
      @query = '' OR instr(lower(users.display_name), lower(@query)) > 0 OR CAST(users.id AS TEXT)=@query
      OR EXISTS(SELECT 1 FROM password_credentials WHERE user_id=users.id AND instr(username_normalized,lower(@query))>0)
      OR EXISTS(SELECT 1 FROM listener_affiliations f JOIN identity_directory d ON d.kind=f.kind AND d.id=f.target
        WHERE f.user_id=users.id AND instr(lower(d.name), lower(@query))>0)
    ) END
  ORDER BY users.created_at DESC, users.id DESC
  LIMIT @limit OFFSET @offset
  )
  SELECT
    users.id,
    users.display_name AS nickname,
    page.total,
    (SELECT '/api/avatars/'||version FROM user_avatars WHERE user_id=users.id) AS avatarUrl,
    (SELECT json_group_array(json_object('kind',d.kind,'name',d.name,'managed',r.id IS NOT NULL,'hidden',h.target IS NOT NULL))
      FROM listener_affiliations f JOIN identity_directory d ON d.kind=f.kind AND d.id=f.target
      LEFT JOIN identity_requests r ON r.user_id=f.user_id AND r.kind=f.kind AND r.target=f.target AND r.state='approved'
      LEFT JOIN hidden_affiliations h ON h.user_id=f.user_id AND h.kind=f.kind AND h.target=f.target
      WHERE f.user_id=users.id) identities,
    (SELECT count(*) FROM community_actions f JOIN users u ON u.id=f.target AND u.status='active'
      WHERE f.user_id=users.id AND f.kind='follow') followedPeople,
    (SELECT count(*) ${followedOrganizations} WHERE f.user_id=users.id) followedOrgs,
    (SELECT count(*) FROM community_actions f JOIN users u ON u.id=f.user_id AND u.status='active'
      WHERE f.target=users.id AND f.kind='follow') fans,
    (SELECT seen FROM user_activity WHERE principal='user:'||users.id) lastSeen,
    (SELECT username FROM password_credentials WHERE user_id=users.id) username,
    EXISTS(SELECT 1 FROM auth_identities WHERE user_id=users.id AND provider='phone') hasPhone,
    EXISTS(SELECT 1 FROM writers WHERE user_id=users.id) writer,
    (SELECT group_concat(d.name,' · ') FROM identity_requests r JOIN identity_directory d ON d.kind=r.kind AND d.id=r.target WHERE r.user_id=users.id AND r.state='approved') organizations,
    EXISTS(SELECT 1 FROM platform_owners WHERE user_id=users.id) isOwner,
    EXISTS(SELECT 1 FROM active_platform_roles WHERE user_id=users.id) isPlatformAdmin,
    strftime('%Y-%m-%dT%H:%M:%SZ', users.created_at) AS registeredAt,
    EXISTS(SELECT 1 FROM password_credentials WHERE user_id = users.id) AS hasPassword,
    EXISTS(SELECT 1 FROM auth_identities WHERE user_id = users.id AND provider = 'apple') AS hasApple
  FROM page JOIN users ON users.id=page.id
  ORDER BY users.created_at DESC, users.id DESC
`);

app.get('/api/admin/app-users', authenticateToken, requireAdmin, (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const page = typeof req.query.page === 'string' ? Number(req.query.page) : 0;
  const offset = page * adminAppUsersPageSize;
  if (!Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(offset)) {
    return res.status(400).json({ error: 'Invalid page.' });
  }

  const filter = typeof req.query.filter === 'string' ? req.query.filter : '';
  const exact = /^#[1-9]\d{0,14}$/.test(query) ? Number(query.slice(1)) : 0;
  const rows = listAdminAppUsers.all({ query, filter, exact, limit: adminAppUsersPageSize + 1, offset }) as {
    id: number;
    nickname: string;
    total: number; identities: string;
    isPlatformAdmin: number;
    registeredAt: string | null;
    hasPassword: number;
    hasApple: number;
  }[];
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    total: rows[0]?.total ?? 0,
    users: rows.slice(0, adminAppUsersPageSize).map(({total,identities,...user}) => ({
      identities: JSON.parse(identities),
      ...user,
      activity:metric.activity(user.id),
      isPlatformAdmin:Boolean(user.isPlatformAdmin),
      hasPassword: Boolean(user.hasPassword),
      hasApple: Boolean(user.hasApple),
    })),
    hasMore: rows.length > adminAppUsersPageSize,
  });
});

app.get('/api/accounts', authenticateToken, requireAdmin, (_req, res) => {
  const accounts = db
    .prepare(`
      SELECT id, password_hash='!members-only' AS membersOnly,
        (SELECT json_group_array(json_object('id',u.id,'name',u.display_name))
          FROM identity_requests r JOIN users u ON u.id=r.user_id AND u.status='active'
          WHERE r.kind='label' AND r.state='pending' AND r.target=accounts.id) AS pendingMembers,
        (SELECT json_group_array(json_object('id',u.id,'name',u.display_name))
          FROM identity_requests r JOIN users u ON u.id=r.user_id AND u.status='active'
          WHERE r.kind='label' AND r.state='approved' AND r.target=accounts.id) AS members, account_type, username, display_name, logo_url, contact_name, contact_info, linked_entity_id, status, notes, created_at, updated_at
      FROM accounts
      ORDER BY updated_at DESC, id DESC
    `)
    .all()
    .map(toPublicAccount);
  res.json(accounts);
});

app.post('/api/accounts', authenticateToken, requireAdmin, requireRecent, async (req, res) => {
  const {
    account_type,
    username,
    display_name,
    password,
    logo_url,
    contact_name,
    contact_info,
    linked_entity_id,
    status,
    notes
  } = req.body;

  if (!hasText(username) || !hasText(display_name) || (!access.unified() && account_type !== 'label' && !hasText(password))) {
    return res.status(400).json({ error: 'Username, display name, and initial password are required.' });
  }

  try {
    const passwordHash = !access.unified() && hasText(password) && !(account_type==='label' && req.body.membersOnly===true) ? await bcrypt.hash(password, 10) : '!members-only';
    const info = db.prepare(`
      INSERT INTO accounts (account_type, username, display_name, password_hash, logo_url, contact_name, contact_info, linked_entity_id, status, notes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(
      normalizeAccountType(account_type),
      username.trim(),
      display_name.trim(),
      passwordHash,
      logo_url || '',
      contact_name || '',
      contact_info || '',
      linked_entity_id || '',
      status || 'active',
      notes || ''
    );
    res.json({ id: info.lastInsertRowid });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

const labelHasMembers = (id: string) => db.prepare(`
  SELECT 1 FROM listener_affiliations WHERE kind='label' AND target=?
  UNION ALL SELECT 1 FROM identity_requests WHERE kind='label' AND target=? AND state IN ('pending','approved')
  LIMIT 1`).get(id,id);
const labelMemberWarning = {error:'该厂牌仍有成员或待审申请。请先启用厂牌，在「用户与角色」核实并解除绑定。'};

app.put('/api/accounts/:id', authenticateToken, requireAdmin, requireRecent, async (req, res) => {
  const {
    account_type,
    username,
    display_name,
    password,
    logo_url,
    contact_name,
    contact_info,
    linked_entity_id,
    status,
    notes
  } = req.body;

  if (!hasText(username) || !hasText(display_name)) {
    return res.status(400).json({ error: 'Username and display name are required.' });
  }

  try {
    if (password != null && typeof password !== 'string') return res.status(400).json({ error: 'Invalid password.' });
    const passwordHash = access.unified() || account_type==='label' && req.body.membersOnly===true ? '!members-only'
      : hasText(password) ? await bcrypt.hash(password, 10) : null;
    const existing=db.prepare("SELECT account_type,password_hash='!members-only' AS membersOnly FROM accounts WHERE id=?").get(req.params.id) as any;
    if (existing?.account_type==='label' && normalizeAccountType(account_type)!=='label' && labelHasMembers(req.params.id))
      return res.status(409).json(labelMemberWarning);
    if (existing?.membersOnly && !passwordHash && (req.body.membersOnly===false || account_type!=='label'))
      return res.status(400).json({error:'启用独立登录时需要设置新密码'});
    const result = db.prepare(`
      UPDATE accounts SET
        account_type = ?, username = ?, display_name = ?, password_hash = COALESCE(?, password_hash),
        logo_url = ?, contact_name = ?, contact_info = ?, linked_entity_id = ?, status = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      normalizeAccountType(account_type), username.trim(), display_name.trim(), passwordHash, logo_url || '',
      contact_name || '', contact_info || '', linked_entity_id || '', status || 'active', notes || '', req.params.id
    );
    if (!result.changes) return res.status(404).json({ error: 'Account not found.' });
    if(passwordHash || (status && status!=='active') || normalizeAccountType(account_type)!==existing.account_type)
      sessions.revokeAll('account:'+Number(req.params.id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.delete('/api/accounts/:id', authenticateToken, requireAdmin, requireRecent, (req, res) => {
  try {
    if (labelHasMembers(req.params.id)) return res.status(409).json(labelMemberWarning);
    db.prepare('DELETE FROM accounts WHERE id = ?').run(req.params.id);
    sessions.revokeAll('account:'+Number(req.params.id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/admin/password', authenticateToken, async (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!hasText(oldPassword) || !hasText(newPassword)) {
    return res.status(400).json({ error: 'Current and new passwords are required.' });
  }

  try {
    const user = (req as any).user;
    if (user.personalAdmin || (req as any).claims.accessId) return res.status(403).json({error:'请在个人账号中修改密码'});
    const table = user.role === 'admin' ? 'admin_users' : 'accounts';
    const row = user.role === 'admin'
      ? db.prepare('SELECT id, password_hash FROM admin_users WHERE username = ?').get(user.username) as any
      : db.prepare('SELECT id, password_hash FROM accounts WHERE id = ?').get(user.accountId) as any;

    if (!row || !await bcrypt.compare(oldPassword, row.password_hash)) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    const result = db.prepare(`UPDATE ${table} SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND password_hash = ?`)
      .run(passwordHash, row.id, row.password_hash);
    if (!result.changes) return res.status(409).json({ error: 'Credentials changed. Please sign in again.' });
    sessions.others((req as any).claims);
  res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

// Helper to delete local image
const deleteLocalImage = (imageUrl: string, references?: ReturnType<typeof collectImageReferences>) => {
  const normalized = normalizeUploadUrl(imageUrl);
  if (!normalized || (references ?? collectImageReferences()).has(normalized)) return;
  const filepath = path.join(uploadsDir, normalized.slice('/uploads/'.length));
  try {
    fs.rmSync(filepath, { force: true });
  } catch (err) {
    console.error('Failed to delete image file:', err);
  }
};

// Image Upload API
const handleImageUpload = (middleware: express.RequestHandler): express.RequestHandler => (req, res) => {
  middleware(req, res, err => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? 'File size exceeds 300 KB limit' : err.message;
      return res.status(400).json({ error: message });
    }
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const fileUrl = `/uploads/${path.relative(uploadsDir, req.file.path).split(path.sep).join('/')}`;
    res.json({ url: fileUrl });
  });
};

app.post('/api/upload', authenticateToken, handleImageUpload(upload));
app.post('/api/events/:slug/upload/:category/:stopId?', authenticateToken, handleImageUpload(eventUpload));

app.get('/api/admin/assets', authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const files = await collectUploadFiles(uploadsDir);
    const references = collectImageReferences();
    const assets = files
      .map(asset => {
        const refs = references.get(asset.url) || [];
        return {
          ...asset,
          used: refs.length > 0,
          references: refs
        };
      })
      .sort((a, b) => b.size - a.size || a.path.localeCompare(b.path));

    const totalSize = assets.reduce((sum, asset) => sum + asset.size, 0);
    const unusedAssets = assets.filter(asset => !asset.used);
    const unusedSize = unusedAssets.reduce((sum, asset) => sum + asset.size, 0);

    res.json({
      assets,
      summary: {
        totalCount: assets.length,
        totalSize,
        usedCount: assets.length - unusedAssets.length,
        unusedCount: unusedAssets.length,
        unusedSize
      }
    });
  } catch (err: any) {
    console.error('Failed to inspect assets:', err);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/assets', authenticateToken, requireAdmin, (req, res) => {
  const { url } = req.body;
  const normalizedUrl = normalizeUploadUrl(url);

  if (!normalizedUrl) {
    return res.status(400).json({ error: 'Invalid image URL' });
  }

  try {
    const references = collectImageReferences();
    const refs = references.get(normalizedUrl) || [];
    if (refs.length > 0) {
      return res.status(409).json({ error: 'Image is still in use', references: refs });
    }

    const relativePath = normalizedUrl.replace(/^\/uploads\//, '');
    const filepath = path.join(uploadsDir, relativePath);
    if (!filepath.startsWith(uploadsDir)) {
      return res.status(400).json({ error: 'Invalid image path' });
    }

    if (!fs.existsSync(filepath)) {
      return res.status(404).json({ error: 'Image file not found' });
    }

    fs.unlinkSync(filepath);
    res.json({ success: true });
  } catch (err: any) {
    console.error('Failed to delete unused asset:', err);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/upload', authenticateToken, (req, res) => {
  const { url } = req.body ?? {};
  if (!normalizeUploadUrl(url)) {
    return res.status(400).json({ error: 'Invalid image URL' });
  }
  try {
    deleteLocalImage(url);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Bands API

db.exec(`CREATE TABLE IF NOT EXISTS map_receipts(
  submission INTEGER PRIMARY KEY REFERENCES map_submissions(id) ON DELETE CASCADE,
  owner INTEGER REFERENCES users(id), digest TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS map_receipts_owner ON map_receipts(owner,submission);`);
const receiptHash = (value:string) => createHash('sha256').update(value).digest('hex');
const submissionStatus = `SELECT m.id,m.kind,m.created_at,m.status,m.reviewed_at,
  CASE WHEN m.status='rejected' THEN m.review_note END note
  FROM map_receipts r JOIN map_submissions m ON m.id=r.submission`;
app.get('/api/map-submissions/mine', requireAppUser, (req,res)=>{
  const before=Number(req.query.before)||Number.MAX_SAFE_INTEGER;
  const rows = db.prepare(submissionStatus+' WHERE r.owner=? AND m.id<? ORDER BY m.id DESC LIMIT 31')
    .all((req as any).appUser.userId,before) as any[];
  res.set('Cache-Control','private, no-store').json({items:rows.slice(0,30),next:rows.length>30?rows[29].id:null});
});
app.post('/api/map-submissions/status', rateLimit(30,60000), (req,res)=>{
  const digest=receiptHash(String(req.body?.receipt||'').trim());
  const row=db.prepare(submissionStatus+' WHERE r.digest=?').get(digest);
  res.set('Cache-Control','private, no-store');
  if(!row)return res.status(404).json({error:'没有找到这份回执，请确认查询码'});
  res.json(row);
});

const submissionLimit = rateLimit(15, 10 * 60 * 1000);
const publicationTargets = {
  band: { table: 'bands', key: 'band_id' },
  venue: { table: 'venues', key: 'venue_id' },
  room: { table: 'rehearsal_rooms', key: 'room_id' },
  spot: { table: 'spots', key: 'spot_id' },
} as const;

const submissionUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 300 * 1024, files: 1, fields: 1, fieldSize: 192 * 1024 } }).single('image');

function submissionImageType(buffer: Buffer) {
  if (buffer.length < 12) return null;
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'image/jpeg';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function getSubmissionTarget(kind: SubmissionKind, id: number, withLinks = false) {
  const { table } = publicationTargets[kind];
  const entry = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (entry && kind === 'band' && withLinks) entry.links = submissionLinks(entry, extraBandLinks(db, id));
  return entry;
}

app.post('/api/map-submissions', submissionLimit, optionalAppUser, (req, res, next) => {
  submissionUpload(req, res, error => {
    if (error) return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? '图片须压缩到 300KB 以内。' : '报名资料过大或格式不正确，请精简后重试。' });
    next();
  });
}, (req, res) => {
  let submission;
  try {
    submission = req.is('multipart/form-data') ? JSON.parse(req.body.submission) : req.body;
  } catch {
    return res.status(400).json({ error: '报名资料格式不正确。' });
  }
  const { kind, values, targetId, original } = submission ?? {};
  if (!isSubmissionKind(kind)) return res.status(400).json({ error: '请选择报名类别。' });
  if (targetId != null && (!Number.isSafeInteger(targetId) || targetId < 1)) return res.status(400).json({ error: '请选择要修改的条目。' });
  const target = targetId == null ? null : getSubmissionTarget(kind, targetId, values?.links !== undefined);
  if (targetId != null && !target) return res.status(404).json({ error: '找不到要修改的条目。' });
  if (target) {
    const current = mapEntrySnapshot(kind, target);
    if (!original || typeof original !== 'object' || Object.entries(current).some(([key, value]) =>
      key === 'links' ? !Array.isArray(original.links) || !sameSubmissionLinks(current.links!, original.links) : original[key] !== value)) {
      return res.status(409).json({ error: '原条目在填写期间已更新。请刷新后重新选择该条目，再提交更正。' });
    }
  }
  const imageType = req.file && submissionImageType(req.file.buffer);
  if (req.file && !imageType) return res.status(400).json({ error: '请上传 JPG、PNG 或 WebP 图片。' });
  let payload;
  try {
    payload = validateSubmission(kind, values, mapRegions, target);
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
  if (target && !changedMapKeys(kind, payload, mapEntrySnapshot(kind, target), Boolean(req.file)).length) {
    return res.status(400).json({ error: '请至少修改一项资料后再提交。' });
  }
  const owner=(req as any).appUser;
  const receipt=owner&&!owner.onboarding ? null : randomUUID();
  const id=db.transaction(()=>{
    const result = db.prepare('INSERT INTO map_submissions (kind, payload, target_id, original_payload, image, image_type) VALUES (?, ?, ?, ?, ?, ?)')
    .run(kind, JSON.stringify(payload), targetId ?? null, target ? JSON.stringify(target) : null, req.file?.buffer ?? null, imageType ?? null);
    db.prepare('INSERT INTO map_receipts(submission,owner,digest) VALUES(?,?,?)')
      .run(result.lastInsertRowid,receipt ? null : owner.userId,receipt ? receiptHash(receipt) : null);
    return Number(result.lastInsertRowid);
  })();
  res.status(201).json({id,receipt});
});

app.get('/api/map-submissions/:id/image', (req, res) => {
  sendSubmissionImage(req, res, true);
});

app.get('/api/admin/map-submissions/:id/image', authenticateToken, requireAdmin, (req, res) => {
  sendSubmissionImage(req, res, false);
});

function sendSubmissionImage(req: express.Request, res: express.Response, publicOnly: boolean) {
  const row = db.prepare('SELECT image, image_type, status, kind, published_id FROM map_submissions WHERE id = ?').get(req.params.id) as
    { image: Buffer | null; image_type: string; status: string; kind: SubmissionKind; published_id: number | null } | undefined;
  if (!row?.image) return res.sendStatus(404);
  if (publicOnly) {
    const expectedUrl = `/api/map-submissions/${Number(req.params.id)}/image`;
    const entry = row.published_id != null && row.status === 'approved'
      ? getSubmissionTarget(row.kind, row.published_id)
      : null;
    if (entry?.image_url !== expectedUrl) return res.sendStatus(404);
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.type(row.image_type).send(row.image);
}

app.get('/api/admin/map-submissions', authenticateToken, requireAdmin, (req, res) => {
  const status = req.query.status ?? 'pending';
  if (status !== 'pending' && status !== 'approved' && status !== 'rejected') return res.status(400).json({ error: '审核状态无效。' });
  const before = Number(req.query.before ?? Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(before) || before < 1) return res.status(400).json({ error: '分页参数无效。' });
  const rows = db.prepare('SELECT id, kind, payload, status, created_at, reviewed_at, review_note, published_id, target_id, original_payload, image IS NOT NULL AS has_image FROM map_submissions WHERE status = ? AND id < ? ORDER BY id DESC LIMIT 51')
    .all(status, before) as { id: number; payload: string; original_payload: string | null }[];
  const items = rows.slice(0, 50);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items: items.map(row => ({ ...row, payload: JSON.parse(row.payload), original_payload: row.original_payload ? JSON.parse(row.original_payload) : null })), next: rows.length > 50 ? items[49].id : null });
});

type ReviewRow = { kind: SubmissionKind; status: string; target_id: number | null; original_payload: string | null; has_image: number };

const approveSubmission = db.transaction((id: number, row: ReviewRow, values: ReturnType<typeof validateSubmission>, includeImage: boolean) => {
  const latest = db.prepare('SELECT status FROM map_submissions WHERE id = ?').get(id) as { status: string } | undefined;
  if (latest?.status !== 'pending') return 'reviewed';

  const useUploadedImage = includeImage && Boolean(row.has_image);
  const { table, key } = publicationTargets[row.kind];
  // Pre-upgrade corrections did not snapshot platform rows. Never replace
  // links the submitter and reviewer could not see on these older drafts.
  const withLinks = row.original_payload && Array.isArray(JSON.parse(row.original_payload).links);
  const target = row.target_id ? getSubmissionTarget(row.kind, row.target_id, withLinks) : null;
  if (row.target_id && (!target || JSON.stringify(target) !== row.original_payload)) return 'stale';

  const extra = values.links?.filter(link => !isLegacyLink(link));
  const previous = target && withLinks ? submissionLinks(target).filter(link => !isLegacyLink(link)) : [];
  if (row.target_id && !withLinks && extra?.length && extraBandLinks(db, row.target_id).length) return 'stale';

  const fields = ['province_id', 'province_zh', 'city_id', 'city_zh', ...fieldsFor(row.kind).map(field => field.key)]
    .filter(field => {
      if (!target) return true;
      if (field === 'image_url') return useUploadedImage || Boolean(values.image_url && values.image_url !== target.image_url);
      if (['province_id', 'province_zh', 'city_id', 'city_zh'].includes(field)
        && values.province_id === String(target.province_id ?? '') && values.city_id === String(target.city_id ?? '')) return false;
      return values[field] !== String(target[field] ?? '');
    });
  const insertValues = fields.map(field => {
    if (field === 'image_url' && useUploadedImage) return `/api/map-submissions/${id}/image`;
    if (field === 'capacity') return values.capacity ? Number(values.capacity) : null;
    return values[field];
  });
  let publishedId: number | bigint;
  if (row.target_id) {
    if (fields.length) db.prepare(`UPDATE ${table} SET ${fields.map(field => `${field} = ?`).join(', ')} WHERE id = ?`)
      .run(...insertValues, row.target_id);
    publishedId = row.target_id;
  } else {
    const result = db.prepare(`INSERT INTO ${table} (${key}, ${fields.join(', ')}) VALUES (${['?', ...fields.map(() => '?')].join(', ')})`)
      .run(randomUUID(), ...insertValues);
    publishedId = result.lastInsertRowid;
  }
  if (extra && !sameSubmissionLinks(extra, previous)) replaceExtraBandLinks(db, Number(publishedId), extra);
  const update = db.prepare("UPDATE map_submissions SET status = 'approved', payload = ?, reviewed_at = CURRENT_TIMESTAMP, published_id = ? WHERE id = ? AND status = 'pending'")
    .run(JSON.stringify(values), publishedId, id);
  if (update.changes !== 1) throw new Error('Submission already reviewed');
  return 'approved';
});

app.post('/api/admin/map-submissions/:id/review', authenticateToken, requireAdmin, authenticatedMutationRateLimit, (req, res) => {
  const id = Number(req.params.id);
  const { decision, values, reason, includeImage } = req.body ?? {};
  if (!Number.isSafeInteger(id) || id < 1 || (decision !== 'approve' && decision !== 'reject')) {
    return res.status(400).json({ error: '审核操作无效。' });
  }
  const row = db.prepare('SELECT kind, status, target_id, original_payload, image IS NOT NULL AS has_image FROM map_submissions WHERE id = ?').get(id) as ReviewRow | undefined;
  if (!row) return res.status(404).json({ error: '找不到这条报名。' });
  if (row.status !== 'pending') return res.status(409).json({ error: '这条报名已经审核。' });
  if (decision === 'reject') {
    if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500) {
      return res.status(400).json({ error: '请填写驳回原因，最多 500 个字符。' });
    }
    const result = db.prepare("UPDATE map_submissions SET status = 'rejected', review_note = ?, reviewed_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'")
      .run(reason.trim(), id);
    if (result.changes !== 1) return res.status(409).json({ error: '这条报名已经审核。' });
    return res.json({ success: true });
  }
  let payload;
  try {
    payload = validateSubmission(row.kind, values, mapRegions, row.original_payload ? JSON.parse(row.original_payload) : null);
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
  const result = approveSubmission.immediate(id, row, payload, includeImage !== false);
  if (result === 'reviewed') return res.status(409).json({ error: '这条报名已经审核。' });
  if (result === 'stale') {
    return res.status(409).json({ error: '原条目已修改或删除。请检查地图现有资料，再处理这条申请。' });
  }
  res.json({ success: true });
});

// A visitor navigating the genre graph needs only the small public cards.
// Never include contacts, artist biographies or per-viewer follow state here.
const genreBands = db.prepare(`
  SELECT id, name, name_zh, city_zh, image_url, genre,
    ${bandFans} AS cheerCount
  FROM bands ORDER BY id
`);
app.get('/api/genres/bands', (req, res) => {
  sendDirectory('genreBands', req, res, () => genreBands.all());
});

const directoryBands = db.prepare(`
  SELECT bands.*, ${bandFans} AS cheer_count, ${viewerFollowsBand} AS viewer_has_cheered
  FROM bands
  ORDER BY bands.id ASC
`);

app.get('/api/bands', optionalAppUser, (req, res) => {
  const appUser = (req as any).appUser as AppUserToken | null;
  sendDirectory('bands', req, res, () => {
    const rows = directoryBands.all(appUser?.userId || -1) as any[];
    const labels = labelSummaries(rows);
    // SQLite creates fresh rows for each request. Enrich them once rather
    // than cloning every large directory entry twice.
    for (const band of rows) {
      band.public_slug = undefined;
      const tags = bandTags(band.id, band.genre || '');
      band.genreKeywords = searchableGenres(tags);
      band.genreTags = tags;
      band.labelAccountId = band.label_account_id;
      band.label = labels.get(band.label_account_id) ?? null;
      band.cheerCount = Number(band.cheer_count || 0);
      band.viewerHasCheered = Boolean(band.viewer_has_cheered);
    }
    return rows;
  });
});

// Old TestFlight clients use these names. Both routes mutate the same relationship.
const legacyBandFollow: express.RequestHandler = (req, res) => {
  const appUser = (req as any).appUser as AppUserToken;
  const band = db.prepare('SELECT id FROM bands WHERE id = ?').get(req.params.id) as { id: number } | undefined;
  if (!band) return res.status(404).json({ error: 'Band not found.' });
  const { following, fans } = setOrganizationFollow(db, appUser.userId, 'band', band.id, req.method === 'POST', true);
  res.status(following ? 201 : 200).json({ cheered: following, cheerCount: fans });
};
const legacyFollowLimit = rateLimit(60, 60 * 1000, undefined, true);
app.post('/api/bands/:id/cheers', requireAppUser, legacyFollowLimit, legacyBandFollow);
app.delete('/api/bands/:id/cheers', requireAppUser, legacyFollowLimit, legacyBandFollow);

// Compare only edited fields so an unrelated save from a manager can coexist
// with the admin's changes. Never allow editing a directory join key in place.
const directoryConflict = (message: string): never => {
  throw Object.assign(new Error(message), { status:409 });
};
const mergeDirectoryEdit = (previous: any, body: any, key: 'band_id'|'venue_id') => {
  if (Object.hasOwn(body,key) && body[key] !== previous[key])
    directoryConflict('内部编号用于关联历史演出，保存后不可修改。');
  if (body.expectedFields) {
    for (const field of Object.keys(previous)) {
      if (!Object.hasOwn(body,field)) continue;
      const current = String(previous[field] ?? '');
      if (current !== String(body.expectedFields[field] ?? '') && current !== String(body[field] ?? ''))
        directoryConflict('其他成员刚刚修改了相同的资料，请保留修改并重新打开条目核对。');
    }
    if (body.band_hub && !sameSubmissionLinks(body.expectedLinks || [], submissionLinks(previous, extraBandLinks(db, previous.id))))
      directoryConflict('乐队主页链接已更新，请重新打开条目后核对。');
  }
  return { ...previous, ...body };
};

const usedInEvent = (kind:'band'|'venue', key:string) => {
  const includes = (ids:unknown) => Array.isArray(ids) && ids.some(id => String(id)===key);
  return db.prepare('SELECT lineup,stops FROM featured_events').all().some((event:any) =>
    kind === 'venue' ? parseJsonArray(event.stops).some((s:any) => String(s?.venue_id)===key) :
    parseJsonArray(event.lineup).some((d:any) => includes(d?.bandIds)) ||
      parseJsonArray(event.stops).some((s:any) => includes(s?.bandIds) || includes(s?.guestBandIds)));
};

const writeBand = db.transaction((req: express.Request, id: number | null) => {
  if (id != null) ensureLabelResourceAccess(req, 'bands', String(id));
  const previous = id == null ? undefined : db.prepare('SELECT * FROM bands WHERE id = ?').get(id) as any;
  if (id != null && !previous) return null;
  const body = previous ? mergeDirectoryEdit(previous, req.body, 'band_id') : req.body;
  const genre = selectedGenres(body.genre, previous?.genre);
  const labelAccountId = normalizeScopedLabelAccountId(req, body.label_account_id);
  const values = [
    body.province_id, body.province_zh, body.city_id, body.city_zh, body.band_id, body.name, body.name_zh,
    genre, body.intro, body.image_url, body.contact_info,
    body.band_hub || body.netease_url === undefined ? previous?.netease_url ?? null : body.netease_url,
    body.band_hub || body.xiaohongshu_url === undefined ? previous?.xiaohongshu_url ?? null : body.xiaohongshu_url,
    labelAccountId,
  ];
  if (id == null) {
    const result = db.prepare(`INSERT INTO bands (province_id, province_zh, city_id, city_zh, band_id, name, name_zh, genre, intro, image_url, contact_info, netease_url, xiaohongshu_url, label_account_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...values);
    id = Number(result.lastInsertRowid);
  } else {
    const result = db.prepare(`UPDATE bands SET province_id=?, province_zh=?, city_id=?, city_zh=?, band_id=?, name=?, name_zh=?, genre=?, intro=?, image_url=?, contact_info=?, netease_url=?, xiaohongshu_url=?, label_account_id=? WHERE id=?`)
      .run(...values, id);
    if (!result.changes) return null;
  }
  if (body.band_hub !== undefined) saveBandHub(db, id, body.band_hub);
  return id;
});

app.post('/api/bands', authenticateToken, (req, res) => {
  if (req.body.band_hub !== undefined && !isAdminRequest(req)) return res.status(403).json({ error: '没有权限编辑乐队主页链接。' });
  try {
    const id = writeBand.immediate(req, null);
    res.json({id, record: db.prepare('SELECT * FROM bands WHERE id=?').get(id)});
  } catch (error: any) {
    res.status(400).json({ error: error.code === 'SQLITE_CONSTRAINT_UNIQUE' && String(error.message).includes('public_slug') ? '这个乐队主页地址已被使用。' : error.message });
  }
});

app.put('/api/bands/:id', authenticateToken, (req, res) => {
  if (req.body.band_hub !== undefined && !isAdminRequest(req)) return res.status(403).json({ error: '没有权限编辑乐队主页链接。' });
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: '无效的乐队编号。' });
  try {
    if (writeBand.immediate(req, id) == null) return res.status(404).json({ error: 'Band not found' });
    res.json({success:true, record: db.prepare('SELECT * FROM bands WHERE id=?').get(id)});
  } catch (error: any) {
    res.status(error.status || 400).json({ error: error.code === 'SQLITE_CONSTRAINT_UNIQUE' && String(error.message).includes('public_slug') ? '这个乐队主页地址已被使用。' : error.message });
  }
});

app.delete('/api/bands/:id', authenticateToken, (req, res) => {
  try {
    ensureLabelResourceAccess(req, 'bands', req.params.id);
    const band = db.prepare('SELECT image_url,band_id FROM bands WHERE id = ?').get(req.params.id) as any;
    if (band && usedInEvent('band', band.band_id)) return res.status(409).json({error:'演出阵容仍有关联，请先调整演出资料。'});
    db.prepare('DELETE FROM bands WHERE id = ?').run(req.params.id);
    if (band && band.image_url) {
      deleteLocalImage(band.image_url);
    }
    res.json({ success: true });
  } catch (error: any) {
    if (String(error.code).startsWith('SQLITE_CONSTRAINT') && db.prepare('SELECT 1 FROM releases WHERE band_id = ?').get(req.params.id)) {
      return res.status(409).json({ error: '该乐队仍有关联发行作品，请先调整作品归属。' });
    }
    res.status(400).json({ error: error.message });
  }
});

// Venues API
const venuesDirectory = db.prepare('SELECT * FROM venues');
app.get('/api/venues', (req, res) => {
  sendDirectory('venues', req, res, () => venuesDirectory.all());
});

app.post('/api/venues', authenticateToken, requireAdmin, (req, res) => {
  const { province_id, province_zh, city_id, city_zh, venue_id, name, name_zh, address, capacity, intro, image_url, contact_info, ticket_url } = req.body;
  try {
    const info = db.prepare(`
      INSERT INTO venues (province_id, province_zh, city_id, city_zh, venue_id, name, name_zh, address, capacity, intro, image_url, contact_info, ticket_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(province_id, province_zh, city_id, city_zh, venue_id, name, name_zh, address, capacity, intro, image_url, contact_info, ticket_url);
    res.json({ id:info.lastInsertRowid,record:db.prepare('SELECT * FROM venues WHERE id=?').get(info.lastInsertRowid) });
  } catch (error: any) {
    res.status(error.status || 400).json({ error: error.message });
  }
});

app.put('/api/venues/:id', authenticateToken, requireAdmin, (req, res) => {
  try {
    const previous = db.prepare('SELECT * FROM venues WHERE id=?').get(req.params.id);
    if (!previous) return res.status(404).json({error:'Venue not found'});
    const { province_id, province_zh, city_id, city_zh, venue_id, name, name_zh, address, capacity, intro, image_url, contact_info, ticket_url } =
      mergeDirectoryEdit(previous,req.body,'venue_id');
    const result = db.prepare(`
      UPDATE venues SET 
        province_id = ?, province_zh = ?, city_id = ?, city_zh = ?, venue_id = ?, name = ?, name_zh = ?, address = ?, capacity = ?, intro = ?, image_url = ?, contact_info = ?, ticket_url = ?
      WHERE id = ?
    `).run(province_id, province_zh, city_id, city_zh, venue_id, name, name_zh, address, capacity, intro, image_url, contact_info, ticket_url, req.params.id);
    if (!result.changes) return res.status(404).json({ error: 'Venue not found' });
    res.json({success:true,record:db.prepare('SELECT * FROM venues WHERE id=?').get(req.params.id)});
  } catch (error: any) {
    res.status(error.status || 400).json({ error: error.message });
  }
});

app.delete('/api/venues/:id', authenticateToken, requireAdmin, (req, res) => {
  try {
    const venue = db.prepare('SELECT image_url,venue_id FROM venues WHERE id = ?').get(req.params.id) as any;
    if (venue && usedInEvent('venue',venue.venue_id)) return res.status(409).json({error:'演出仍使用这个场地，请先调整演出资料。'});
    db.prepare('DELETE FROM venues WHERE id = ?').run(req.params.id);
    if (venue && venue.image_url) {
      deleteLocalImage(venue.image_url);
    }
    res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

// Featured Events API
app.get('/api/featured_events', (_req, res) => {
  const events = db.prepare('SELECT * FROM featured_events ORDER BY id DESC').all();
  res.json(events);
});

app.get('/api/featured_events/active', optionalAppUser, (req, res) => {
  const event = db.prepare('SELECT * FROM featured_events WHERE is_active = 1 LIMIT 1').get() as any;
  const userId = (req as any).appUser?.userId ?? null;
  res.json(event ? populateEvents([event], { userId })[0] : null);
});

app.get('/api/featured_events/:slugOrId', optionalAppUser, (req, res) => {
  const { slugOrId } = req.params;
  const event = db.prepare('SELECT * FROM featured_events WHERE slug = ? OR id = ? LIMIT 1').get(slugOrId, slugOrId) as any;
  if (!event) return res.status(404).json({ error: 'Event not found' });
  const userId = (req as any).appUser?.userId ?? null;
  res.json(populateEvents([event], { userId })[0]);
});

// Save and change the featured slot together. A failed insert/update cannot
// unfeature another event, and editing as a label preserves the admin's choice.
const writeEvent = db.transaction((req: express.Request, id?: string) => {
  if (id != null) ensureLabelResourceAccess(req, 'featured_events', id);
  const { slug, title, date_str, location, address, description, intro, image_url, ticket_url,
    is_active, lineup, organizer, status, stops, qr_codes, label_account_id } = req.body;
  const labelId = normalizeScopedLabelAccountId(req, label_account_id);
  const label = getLabelAccount(labelId);
  for (const rows of [lineup, stops, qr_codes]) {
    if (rows != null && !Array.isArray(rows)) throw new Error('Invalid event details');
  }
  validateEventReferences(lineup ?? [], stops ?? []);
  for (const stop of stops ?? []) {
    if (typeof stop.start_at !== 'string') continue;
    const local = stop.start_at.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2}(?:\.\d+)?)?$/);
    if (local) stop.start_at = local[1]+'T'+local[2]+(local[3] || ':00')+'+08:00';
  }
  const active = isAdminRequest(req) && is_active != null
    ? Number([true, 1, '1', 'true'].includes(is_active)) : null;
  // The existing event CSV template supplies intro but no street address.
  const fromCSV = id == null && typeof intro === 'string';
  const fields = [
    slug || null, title, date_str, location, fromCSV ? address ?? '' : address,
    fromCSV ? description ?? intro : description, image_url, ticket_url, active,
    lineup ? JSON.stringify(lineup) : null, label?.display_name || organizer || '', status || 'on_sale',
    stops ? JSON.stringify(stops) : null, qr_codes ? JSON.stringify(qr_codes) : null, labelId
  ];
  if (id == null) {
    const info = db.prepare(`
      INSERT INTO featured_events (slug, title, date_str, location, address, description, image_url, ticket_url,
        is_active, lineup, organizer, status, stops, qr_codes, label_account_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 0), ?, ?, ?, ?, ?, ?)
    `).run(...fields);
    id = String(info.lastInsertRowid);
  } else {
    const result = db.prepare(`
      UPDATE featured_events SET
        slug = ?, title = ?, date_str = ?, location = ?, address = ?, description = ?, image_url = ?, ticket_url = ?,
        is_active = COALESCE(?, is_active), lineup = ?, organizer = ?, status = ?, stops = ?, qr_codes = ?, label_account_id = ?
      WHERE id = ?
    `).run(...fields, id);
    if (!result.changes) return null;
  }
  if (active) db.prepare('UPDATE featured_events SET is_active = 0 WHERE is_active = 1 AND id != ?').run(id);
  capShop.refresh();
  return Number(id);
});

const saveEvent = (req: express.Request, res: express.Response) => {
  try {
    const id = writeEvent.immediate(req, req.params.id);
    if (id == null) return res.status(404).json({ error: 'Event not found' });
    res.json(req.params.id == null ? { id } : { success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
};

app.post('/api/featured_events', authenticateToken, saveEvent);
app.put('/api/featured_events/:id', authenticateToken, saveEvent);

app.delete('/api/featured_events/:id', authenticateToken, (req, res) => {
  try {
    ensureLabelResourceAccess(req, 'featured_events', req.params.id);
    const event = db.prepare('SELECT image_url, qr_codes, stops FROM featured_events WHERE id = ?').get(req.params.id) as any;
    db.transaction(() => {
      db.prepare('DELETE FROM featured_events WHERE id = ?').run(req.params.id);
      capShop.refresh();
    }).immediate();
    const remainingReferences = collectImageReferences();
    if (event && event.image_url) {
      deleteLocalImage(event.image_url, remainingReferences);
    }
    parseJsonArray(event?.qr_codes).forEach((qrCode: any) => {
      if (qrCode?.image_url) deleteLocalImage(qrCode.image_url, remainingReferences);
    });
    parseJsonArray(event?.stops).forEach((stop: any) => {
      if (stop?.poster_url) deleteLocalImage(stop.poster_url, remainingReferences);
      if (Array.isArray(stop?.recap_photos)) {
        stop.recap_photos.forEach((photo: any) => {
          if (photo?.image_url) deleteLocalImage(photo.image_url, remainingReferences);
        });
      }
    });
    res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

const normalizeAlbumPlayerSlug = (value: any) => sanitizePathSegment(value, 'album-player');
const getAlbumPlayerProjectDirectory = (slug: string) => {
  const directory = path.resolve(albumPlayerProjectsDir, normalizeAlbumPlayerSlug(slug));
  const root = `${path.resolve(albumPlayerProjectsDir)}${path.sep}`;
  if (!directory.startsWith(root)) throw new Error('Invalid album player project path.');
  return directory;
};

const getAlbumPlayerEntryFile = (directory: string) => {
  const rootHtmlFiles = fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.html'))
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b));
  const entryFile = rootHtmlFiles.find(file => file.toLowerCase() === 'index.html') || rootHtmlFiles[0];
  if (!entryFile) throw new Error('GitHub repository root must contain an HTML entry file.');
  return entryFile;
};

const getLocalAlbumPlayerUrl = (slug: string, entryFile: string) => `/player-sites/${encodeURIComponent(normalizeAlbumPlayerSlug(slug))}/${encodeURIComponent(entryFile)}`;

const syncingPlayerDirectories = new Set<string>();
class PlayerConflict extends Error {
  constructor(message = '播放器正在同步或资料已更新，请稍后刷新再试。') { super(message); }
}

type PlayerOwner = { id: number; slug: string };
const listPlayerOwners = db.prepare<[], PlayerOwner>('SELECT id, slug FROM album_players');

// The database compares raw slugs, but legacy slugs may point to the same
// normalized directory. Never adopt an unregistered or ambiguous directory.
function checkPlayerDirectory(project: string, owner?: PlayerOwner) {
  const previous = owner && getAlbumPlayerProjectDirectory(owner.slug);
  const owners = listPlayerOwners.all();
  if (owner && !owners.some(row => row.id === owner.id && row.slug === owner.slug)) throw new PlayerConflict();
  for (const row of owners) {
    if (row.id === owner?.id) continue;
    const directory = getAlbumPlayerProjectDirectory(row.slug);
    if (directory === project || directory === previous) {
      throw new PlayerConflict('播放器目录与其他记录冲突，请核对播放器地址。');
    }
  }
  if (project !== previous && fs.lstatSync(project, { throwIfNoEntry: false })) {
    throw new PlayerConflict('这个地址下已有文件，请使用其他播放器地址。');
  }
  const old = previous && fs.lstatSync(previous, { throwIfNoEntry: false });
  if (old && !old.isDirectory()) throw new PlayerConflict('播放器路径不是普通目录，请先核对文件。');
  return Boolean(old);
}

function removePlayerFiles(directory: string) {
  // Only remove a detached, unique directory. Never run delayed cleanup on
  // a live slug that a different player could have claimed in the meantime.
  void fs.promises.rm(directory, { recursive: true, force: true }).catch(error => {
    console.warn('Unable to remove previous album player files:', error.code);
  });
}

async function replaceLocalAlbumPlayerProject(
  slug: string,
  githubUrl: string,
  save: (siteUrl: string) => Database.RunResult,
  owner?: PlayerOwner
) {
  const project = getAlbumPlayerProjectDirectory(slug);
  const previous = getAlbumPlayerProjectDirectory(owner?.slug ?? slug);
  if (syncingPlayerDirectories.has(project) || syncingPlayerDirectories.has(previous)) throw new PlayerConflict();
  checkPlayerDirectory(project, owner);
  const temporary = path.join(albumPlayerProjectsDir, `.sync-${randomUUID()}`);
  const backup = path.join(albumPlayerProjectsDir, `.backup-${randomUUID()}`);
  syncingPlayerDirectories.add(project);
  syncingPlayerDirectories.add(previous);
  let installed = false;
  let backedUp = false;
  try {
    // Network and cloning must always finish before opening a write transaction.
    await execFileAsync('git', ['clone', '--depth', '1', githubUrl, temporary], { timeout: 120000, maxBuffer: 1024 * 1024 });
    const siteUrl = getLocalAlbumPlayerUrl(slug, getAlbumPlayerEntryFile(temporary));
    const result = db.transaction(() => {
      const hasPrevious = checkPlayerDirectory(project, owner);
      const info = save(siteUrl);
      if (info.changes !== 1) throw new PlayerConflict();
      if (hasPrevious) {
        fs.renameSync(previous, backup);
        backedUp = true;
      }
      fs.renameSync(temporary, project);
      installed = true;
      return info;
    }).immediate();
    if (backedUp) removePlayerFiles(backup);
    return { siteUrl, id: result.lastInsertRowid };
  } catch (error: any) {
    // Restore the last working copy on failed swap or SQLite commit.
    if (installed) fs.renameSync(project, temporary);
    if (backedUp) fs.renameSync(backup, previous);
    removePlayerFiles(temporary);
    if (error instanceof PlayerConflict) throw error;
    throw new Error(error?.stderr?.trim() || error?.message || 'Unable to clone the GitHub repository.');
  } finally {
    syncingPlayerDirectories.delete(previous);
    syncingPlayerDirectories.delete(project);
  }
}

const parseHttpUrl = (value: any, fieldName: string) => {
  const text = String(value || '').trim();
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error();
    return url.toString();
  } catch {
    throw new Error(`${fieldName} must be a valid http(s) URL.`);
  }
};

const normalizeAlbumPlayerPayload = (body: any, previous?: string) => {
  const title = String(body.title || '').trim();
  const githubUrl = parseHttpUrl(body.github_url, 'GitHub URL');
  if (!title) throw new Error('Title is required.');
  if (new URL(githubUrl).hostname !== 'github.com') throw new Error('GitHub URL must point to github.com.');
  return {
    slug: normalizeAlbumPlayerSlug(body.slug || title),
    title,
    artist: String(body.artist || '').trim(),
    description: String(body.description || '').trim(),
    githubUrl,
    coverImageUrl: String(body.cover_image_url || '').trim() || null,
    styleLabel: selectedGenres(body.style_label ?? '', previous, true),
    status: ['draft', 'published', 'archived'].includes(body.status) ? body.status : 'draft',
    sortOrder: Number.isFinite(Number(body.sort_order)) ? Number(body.sort_order) : 0
  };
};

// Album Players API
app.get('/api/album_players', (req, res) => {
  const includeUnpublished = req.headers.authorization
    ? (() => {
        try {
          const token = getBearerToken(req);
          if (!token) return false;
          const p = jwt.verify(token,JWT_SECRET) as any;
          return p.role==='admin' && !!validStaff(p,token);
        } catch {
          return false;
        }
      })()
    : false;
  const players = includeUnpublished
    ? db.prepare('SELECT * FROM album_players ORDER BY sort_order DESC, created_at DESC').all()
    : db.prepare(`
        SELECT id, slug, title, artist, description, site_url, cover_image_url, style_label, status, sort_order, created_at, updated_at
        FROM album_players
        WHERE status = 'published'
        ORDER BY sort_order DESC, created_at DESC
      `).all();
  res.json(players);
});

app.get('/api/album_players/:slugOrId', (req, res) => {
  const { slugOrId } = req.params;
  const player = db.prepare(`
    SELECT id, slug, title, artist, description, site_url, cover_image_url, style_label, status, sort_order, created_at, updated_at
    FROM album_players
    WHERE status = 'published' AND (slug = ? OR id = ?)
    LIMIT 1
  `).get(slugOrId, slugOrId);
  if (!player) return res.status(404).json({ error: 'Album player not found' });
  res.json(player);
});

app.get('/api/album_players/:id/storage', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const player = db.prepare('SELECT slug FROM album_players WHERE id = ?').get(req.params.id) as { slug?: string } | undefined;
    if (!player?.slug) return res.status(404).json({ error: 'Album player not found' });
    const usage = await measureProjectStorage(getAlbumPlayerProjectDirectory(player.slug));
    res.json({ bytes: usage.bytes, file_count: usage.fileCount, synced: usage.synced });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Unable to calculate local project storage.' });
  }
});

app.post('/api/album_players', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const player = normalizeAlbumPlayerPayload(req.body);
    const { id } = await replaceLocalAlbumPlayerProject(player.slug, player.githubUrl, siteUrl => db.prepare(`
      INSERT INTO album_players (slug, title, artist, description, github_url, site_url, cover_image_url, style_label, status, sort_order, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(player.slug, player.title, player.artist, player.description, player.githubUrl, siteUrl, player.coverImageUrl, player.styleLabel, player.status, player.sortOrder));
    res.json({ id });
  } catch (error: any) {
    res.status(error instanceof PlayerConflict ? 409 : 400).json({ error: error.message });
  }
});

app.put('/api/album_players/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const existing = db.prepare('SELECT id, slug, style_label FROM album_players WHERE id = ?').get(req.params.id) as (PlayerOwner & { style_label: string }) | undefined;
    if (!existing?.slug) return res.status(404).json({ error: 'Album player not found' });
    const player = normalizeAlbumPlayerPayload(req.body, existing.style_label);
    await replaceLocalAlbumPlayerProject(player.slug, player.githubUrl, siteUrl => db.prepare(`
      UPDATE album_players
      SET slug = ?, title = ?, artist = ?, description = ?, github_url = ?, site_url = ?, cover_image_url = ?, style_label = ?, status = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND slug = ?
    `).run(player.slug, player.title, player.artist, player.description, player.githubUrl, siteUrl, player.coverImageUrl,
      player.styleLabel, player.status, player.sortOrder, req.params.id, existing.slug), existing);
    res.json({ success: true });
  } catch (error: any) {
    res.status(error instanceof PlayerConflict ? 409 : 400).json({ error: error.message });
  }
});

app.post('/api/album_players/:id/sync', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const player = db.prepare('SELECT id, slug, github_url FROM album_players WHERE id = ?').get(req.params.id) as
      (PlayerOwner & { github_url: string }) | undefined;
    if (!player?.slug || !player.github_url) return res.status(404).json({ error: 'Album player not found' });
    const { siteUrl } = await replaceLocalAlbumPlayerProject(player.slug, player.github_url, url =>
      db.prepare('UPDATE album_players SET site_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND slug = ? AND github_url = ?')
        .run(url, req.params.id, player.slug, player.github_url), player);
    res.json({ success: true, site_url: siteUrl });
  } catch (error: any) {
    res.status(error instanceof PlayerConflict ? 409 : 400).json({ error: error.message });
  }
});

app.delete('/api/album_players/:id', authenticateToken, requireAdmin, (req, res) => {
  try {
    const player = db.prepare('SELECT id, slug, cover_image_url FROM album_players WHERE id = ?').get(req.params.id) as
      (PlayerOwner & { cover_image_url: string | null }) | undefined;
    if (!player) return res.status(404).json({ error: 'Album player not found' });
    const directory = getAlbumPlayerProjectDirectory(player.slug);
    if (syncingPlayerDirectories.has(directory)) throw new PlayerConflict();
    const retired = path.join(albumPlayerProjectsDir, `.retired-${randomUUID()}`);
    let detached = false;
    try {
      db.transaction(() => {
        const hasDirectory = checkPlayerDirectory(directory, player);
        const result = db.prepare('DELETE FROM album_players WHERE id = ? AND slug = ?').run(req.params.id, player.slug);
        if (!result.changes) throw new PlayerConflict();
        if (hasDirectory) {
          fs.renameSync(directory, retired);
          detached = true;
        }
      }).immediate();
    } catch (error) {
      if (detached) fs.renameSync(retired, directory);
      throw error;
    }
    if (detached) removePlayerFiles(retired);
    if (player.cover_image_url) deleteLocalImage(player.cover_image_url);
    res.json({ success: true });
  } catch (error: any) {
    res.status(error instanceof PlayerConflict ? 409 : 400).json({ error: error.message });
  }
});

// Rehearsal Rooms API
const roomsDirectory = db.prepare('SELECT * FROM rehearsal_rooms');
app.get('/api/rehearsal_rooms', (req, res) => {
  sendDirectory('rooms', req, res, () => roomsDirectory.all());
});

app.post('/api/rehearsal_rooms', authenticateToken, requireAdmin, (req, res) => {
  const { province_id, province_zh, city_id, city_zh, room_id, name, name_zh, address, equipment, price_info, intro, image_url, contact_info } = req.body;
  try {
    const info = db.prepare(`
      INSERT INTO rehearsal_rooms (province_id, province_zh, city_id, city_zh, room_id, name, name_zh, address, equipment, price_info, intro, image_url, contact_info)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(province_id, province_zh, city_id, city_zh, room_id, name, name_zh, address, equipment, price_info, intro, image_url, contact_info);
    res.json({ id: info.lastInsertRowid });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.put('/api/rehearsal_rooms/:id', authenticateToken, requireAdmin, (req, res) => {
  const { province_id, province_zh, city_id, city_zh, room_id, name, name_zh, address, equipment, price_info, intro, image_url, contact_info } = req.body;
  try {
    const result = db.prepare(`
      UPDATE rehearsal_rooms SET 
        province_id = ?, province_zh = ?, city_id = ?, city_zh = ?, room_id = ?, name = ?, name_zh = ?, address = ?, equipment = ?, price_info = ?, intro = ?, image_url = ?, contact_info = ?
      WHERE id = ?
    `).run(province_id, province_zh, city_id, city_zh, room_id, name, name_zh, address, equipment, price_info, intro, image_url, contact_info, req.params.id);
    if (!result.changes) return res.status(404).json({ error: 'Rehearsal room not found' });
    res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.delete('/api/rehearsal_rooms/:id', authenticateToken, requireAdmin, (req, res) => {
  try {
    const room = db.prepare('SELECT image_url FROM rehearsal_rooms WHERE id = ?').get(req.params.id) as any;
    db.prepare('DELETE FROM rehearsal_rooms WHERE id = ?').run(req.params.id);
    if (room && room.image_url) {
      deleteLocalImage(room.image_url);
    }
    res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

// Spots API
const spotsDirectory = db.prepare('SELECT * FROM spots');
app.get('/api/spots', (req, res) => {
  sendDirectory('spots', req, res, () => spotsDirectory.all());
});

app.post('/api/spots', authenticateToken, requireAdmin, (req, res) => {
  const { province_id, province_zh, city_id, city_zh, spot_id, name, name_zh, type, address, business_hours, intro, image_url, contact_info, social_url } = req.body;
  try {
    const info = db.prepare(`
      INSERT INTO spots (province_id, province_zh, city_id, city_zh, spot_id, name, name_zh, type, address, business_hours, intro, image_url, contact_info, social_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(province_id, province_zh, city_id, city_zh, spot_id, name, name_zh, type, address, business_hours, intro, image_url, contact_info, social_url);
    res.json({ id: info.lastInsertRowid });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.put('/api/spots/:id', authenticateToken, requireAdmin, (req, res) => {
  const { province_id, province_zh, city_id, city_zh, spot_id, name, name_zh, type, address, business_hours, intro, image_url, contact_info, social_url } = req.body;
  try {
    const result = db.prepare(`
      UPDATE spots SET 
        province_id = ?, province_zh = ?, city_id = ?, city_zh = ?, spot_id = ?, name = ?, name_zh = ?, type = ?, address = ?, business_hours = ?, intro = ?, image_url = ?, contact_info = ?, social_url = ?
      WHERE id = ?
    `).run(province_id, province_zh, city_id, city_zh, spot_id, name, name_zh, type, address, business_hours, intro, image_url, contact_info, social_url, req.params.id);
    if (!result.changes) return res.status(404).json({ error: 'Spot not found' });
    res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.delete('/api/spots/:id', authenticateToken, requireAdmin, (req, res) => {
  try {
    const spot = db.prepare('SELECT image_url FROM spots WHERE id = ?').get(req.params.id) as any;
    db.prepare('DELETE FROM spots WHERE id = ?').run(req.params.id);
    if (spot && spot.image_url) {
      deleteLocalImage(spot.image_url);
    }
    res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

const getCatalogMetadata = registerReleaseCatalog(app, db, authenticateToken, requireAdmin);

const apiErrorHandler: express.ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return res.status(status).json({ error: 'Invalid request.' });
  }
  console.error('API request failed:', error.code || error.name);
  res.status(500).json({ error: 'Unable to complete this request. Please try again later.' });
};
app.use('/api', apiErrorHandler);

async function startServer() {
  // Never reflect the caller's Host header or descriptive name into preview tags.
  const bandPreview = db.prepare("SELECT name, name_zh, genre AS summary, intro, image_url FROM bands WHERE id = ?");
  const venuePreview = db.prepare("SELECT name, name_zh, address AS summary, intro, image_url FROM venues WHERE id = ?");
  function pageMetadata(req: express.Request) {
    if (req.path !== "/") return getCatalogMetadata(req.path);
    const match = typeof req.query.map === "string" && /^(bands|venues)\.([1-9]\d{0,15})$/.exec(req.query.map);
    if (!match || !Number.isSafeInteger(Number(match[2]))) return null;
    const kind = match[1] === "bands" ? "bands" : "venues";
    const id = Number(match[2]);
    const row = (kind === "bands" ? bandPreview : venuePreview).get(id) as
      { name: string; name_zh: string; summary: string; intro: string; image_url: string } | undefined;
    if (!row) return null;
    const title = row.name_zh || row.name;
    return { title, description: row.intro || row.summary || title, image: row.image_url,
      path: mapShareUrl(kind, id, title) };
  }
  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(async (req, res, next) => {
      try {
        const meta = req.method === "GET" && pageMetadata(req);
        if (!meta) return next();
        const template = await fs.promises.readFile(path.resolve('index.html'), 'utf8');
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.type('html').send(catalogMetadata(html, meta, `http://localhost:${PORT}`));
      } catch (error) { next(error); }
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    const assetsDir = path.join(distPath, 'assets');
    app.use(express.static(distPath, {
      index: false, // Root map links need the metadata handler below.
      setHeaders(res, file) {
        // Only fingerprinted Vite output is immutable. Keep revalidation for
        // HTML, editable uploads, player projects and unversioned brand files.
        if (path.dirname(file) === assetsDir && /-[A-Za-z0-9_-]{8}\.(?:js|css|png|jpe?g|webp|svg|woff2?)$/i.test(file)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }));
    app.get('*', asyncRoute(async (req, res) => {
      const index = path.join(distPath, 'index.html');
      const meta = pageMetadata(req);
      if (!meta) return res.sendFile(index);
      const template = await fs.promises.readFile(index, 'utf8');
      res.type('html').send(catalogMetadata(template, meta, req.path === '/' ? siteOrigin : process.env.PUBLIC_SITE_ORIGIN || siteOrigin));
    }));
  }

  const server = app.listen(PORT, process.env.HOST || "0.0.0.0", () => {
    const address = server.address();
    const port = address && typeof address === 'object' ? address.port : PORT;
    console.log(`Server running on http://localhost:${port}`);
  });
}

startServer();
