import { viewArtwork } from "../components/ArtworkViewer";
import { useResource } from "../hooks/useResource";
import {saveLineup,splitLineup} from "../lib/showLineup";
import {adminFetch} from '../lib/adminFetch';
import GenrePicker from "../genres/GenrePicker";
import { RecordEditSection, inputClass } from "../components/RecordEditSection";
import { compressImageForUpload, formatBytes, uploadLimitBytes } from "../lib/imageCompression";
import { useSession, changeSession, SessionStatus } from '../hooks/useSession';
import React, { useMemo, useState, useEffect, useRef } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { KeyRound, Plus, Trash2, Edit2, Music, MapPin, X, Calendar, Mic2, Coffee, Search, Upload, Image as ImageIcon, HardDrive, Link as LinkIcon, Users, Languages, Disc3, LibraryBig, ArrowUpRight, ChevronDown, Shield, ShieldCheck, ClipboardCheck, Newspaper, ChartColumn, MessageSquare, ContactRound, ShoppingBag, PackageCheck, Coins, ChartNoAxesCombined } from 'lucide-react';
import { loadPage } from '../components/loadPage';
import ProgressiveRows from '../components/ProgressiveRows';
import ImageAssetPicker from '../components/ImageAssetPicker';
import MusicLinksEditor from '../components/MusicLinksEditor';
import { catalogRequest, readCatalogLinks, type BandHub, type CatalogLink } from '../lib/releases';
import { stopTime } from '../lib/eventArchive';
import { contactMethods, parseMapContact, submissionLinks } from '../lib/mapSubmissions';

// A failed panel download must leave navigation and the parent form available.
class AdminPanelBoundary extends React.Component<{ children: React.ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? (
      <div role="alert" className="p-4 text-sm text-orange-200">
        无法加载此面板 <button type="button" className="underline" onClick={() => this.setState({ failed: false })}>重试</button>
      </div>
    ) : this.props.children;
  }
}

function adminPanel<P extends object>(load: () => Promise<{ default: React.ComponentType<P> }>) {
  const Panel = loadPage(load);
  return (props: P) => <AdminPanelBoundary><Panel {...props} /></AdminPanelBoundary>;
}

const AlbumPlayersAdminPanel = adminPanel(() => import('../components/AlbumPlayersAdminPanel'));
const ContentAdminPanel = adminPanel(() => import('./ContentAdminPage'));
const MusicCatalogAdmin = adminPanel(() => import('./MusicCatalogAdmin'));
const CommunityReviewPanel = adminPanel(() => import('./CommunityWorkspace').then(module => ({ default: module.Review })));
const MapSubmissionReviewPanel = adminPanel(() => import('./MapSubmissionPage').then(module => ({ default: module.MapSubmissionReviewPanel })));
const SafetyPanel = adminPanel(() => import('./SafetyPanel'));
const AdminSessions = adminPanel(() => import('./AdminSessions'));
const AdminMetrics = adminPanel(() => import("./AdminMetrics"));
const AdminShop = adminPanel(() => import('./AdminShop'));
const AdminAppUsers = adminPanel(() => import('./AdminAppUsers'));

type EventTicketForm = {
  label: string;
  url: string;
};

type EventRecapPhotoForm = {
  title: string;
  caption: string;
  image_url: string;
};

type EventRecapVideoForm = {
  title: string;
  url: string;
};

type EventStopForm = {
  id: string;
  label: string;
  start_at: string;
  venue_id: string;
  guestBandIds: string[]; poster_url?: string;
  price_text: string;
  tickets: EventTicketForm[];
  recap_photos: EventRecapPhotoForm[];
  recap_video: EventRecapVideoForm;
};

type EventQrCodeForm = {
  title: string;
  image_url: string;
};

type ImageAssetReference = {
  type: string;
  id: number | string;
  title: string;
  field: string;
};

type ImageAsset = {
  filename: string;
  path: string;
  url: string;
  size: number;
  modifiedAt: string;
  used: boolean;
  references: ImageAssetReference[];
};

type ImageAssetSummary = {
  totalCount: number;
  totalSize: number;
  usedCount: number;
  unusedCount: number;
  unusedSize: number;
};

type AdminLanguage = 'zh' | 'en';
type EventMode = 'single' | 'tour';

const createEmptyStop = (index: number, mode: EventMode = 'tour'): EventStopForm => ({
  id: mode === 'tour' ? crypto.randomUUID() : '',
  label: mode === 'single' ? '' : `第 ${index + 1} 站`,
  start_at: '',
  venue_id: '',
  guestBandIds: [],
  price_text: '',
  tickets: [],
  recap_photos: [],
  recap_video: { title: '', url: '' }
});

// Match the server's accepted JSON flags. Strings such as "0" and "false" must not replace the featured show.
const isFeaturedEvent = (value: unknown) =>
  value === true || value === 1 || value === '1' || value === 'true';

// Legacy show records may use numeric IDs. Directory IDs are strings, including values like "007".
const eventBandIds = (ids: unknown): string[] =>
  Array.isArray(ids) ? ids.filter(id => typeof id === 'number' || typeof id === 'string').map(String) : [];

const normalizeStopsForForm = (stops: any): EventStopForm[] => {
  const source = typeof stops === 'string' ? (() => {
    try { return JSON.parse(stops); } catch (e) { return []; }
  })() : stops;

  if (!Array.isArray(source)) return [];

  return source.map((stop, index) => ({
    id: stop.id || '',
    label: stop.label || `第 ${index + 1} 站`,
    start_at: stop.start_at || '',
    venue_id: String(stop.venue_id ?? ''),
    poster_url: stop.poster_url,
    guestBandIds: eventBandIds(stop.guestBandIds ?? stop.guest_band_ids),
    price_text: stop.price_text || stop.priceText || '',
    tickets: Array.isArray(stop.tickets)
      ? stop.tickets.map((ticket: any) => ({
          label: ticket.label || '购票',
          url: ticket.url || ''
        }))
      : [],
    recap_photos: Array.isArray(stop.recap_photos || stop.recapPhotos)
      ? (stop.recap_photos || stop.recapPhotos).map((photo: any) => ({
          title: photo.title || '',
          caption: photo.caption || '',
          image_url: photo.image_url || photo.imageUrl || ''
        }))
      : [],
    recap_video: {
      title: stop.recap_video?.title || stop.recapVideo?.title || '',
      url: stop.recap_video?.url || stop.recapVideo?.url || ''
    }
  }));
};

const slugifySegment = (value: string, fallback: string) => {
  const segment = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return segment || fallback;
};

const toDateTimeLocalValue = (value: string) => {
  const time = stopTime(value);
  // The date input must display the same +08:00 wall time that the editor saves.
  return Number.isFinite(time) ? new Date(time + 8 * 3600000).toISOString().slice(0, 16) : '';
};

const fromDateTimeLocalValue = (value: string) => {
  if (!value) return '';
  if (value.length === 16) return `${value}:00+08:00`;
  if (value.length === 19 && !/[zZ]|[+-]\d{2}:\d{2}$/.test(value)) return `${value}+08:00`;
  return value;
};

const formatStopDateTime = (value: string) => {
  const match = toDateTimeLocalValue(value).match(/^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return value;
  return `${match[1]}.${match[2]} ${match[3]}:${match[4]}`;
};

const buildEventLegacyFields = (source: {
  date_str: string;
  location: string;
  address: string;
  stops: EventStopForm[];
}, venues: any[] = []) => {
  const getVenue = (stop: EventStopForm) => venues.find(venue => venue.venue_id === stop.venue_id);
  const getVenueName = (stop: EventStopForm) => {
    const venue = getVenue(stop);
    return venue ? (venue.name_zh || venue.name) : stop.venue_id;
  };
  const getVenueCity = (stop: EventStopForm) => {
    const venue = getVenue(stop);
    return venue?.city_zh || '';
  };
  const getVenueAddress = (stop: EventStopForm) => {
    const venue = getVenue(stop);
    return venue?.address || getVenueName(stop);
  };

  const stops = source.stops.filter(stop => stop.label || stop.start_at || stop.venue_id);
  const isTour = stops.length > 1;
  if (stops.length === 0) {
    return {
      date_str: source.date_str,
      location: source.location,
      address: source.address
    };
  }

  return {
    date_str: stops
      .map(stop => [isTour ? stop.label : '', formatStopDateTime(stop.start_at)].filter(Boolean).join(' '))
      .filter(Boolean)
      .join(' / '),
    location: stops
      .map(stop => [getVenueCity(stop), getVenueName(stop)].filter(Boolean).join(' '))
      .filter(Boolean)
      .join(' / '),
    address: stops
      .map(stop => {
        const label = isTour ? (stop.label || getVenueCity(stop) || getVenueName(stop)) : '';
        const place = getVenueAddress(stop);
        return [label, place].filter(Boolean).join('：');
      })
      .filter(Boolean)
      .join('；')
  };
};

const cleanEventStopsForSave = (stops: EventStopForm[]) => {
  const isTour = stops.length > 1;
  return stops.map((stop, index) => {
    const recapPhotos = stop.recap_photos
      .map(photo => ({
        title: photo.title.trim(),
        caption: photo.caption.trim(),
        image_url: photo.image_url.trim()
      }))
      .filter(photo => photo.title || photo.caption || photo.image_url);
    const recapVideo = {
      title: stop.recap_video.title.trim(),
      url: stop.recap_video.url.trim()
    };

    return {
      id: stop.id || slugifySegment(stop.label, `stop-${index + 1}`),
      label: stop.label || (isTour ? `第 ${index + 1} 站` : '演出现场'),
      start_at: stop.start_at,
      venue_id: stop.venue_id,
      poster_url: stop.poster_url || undefined,
      price_text: stop.price_text,
      tickets: stop.tickets,
      recap_photos: recapPhotos,
      recap_video: recapVideo.title || recapVideo.url ? recapVideo : undefined
    };
  });
};

const normalizeQrCodesForForm = (qrCodes: any): EventQrCodeForm[] => {
  const source = typeof qrCodes === 'string' ? (() => {
    try { return JSON.parse(qrCodes); } catch (e) { return []; }
  })() : qrCodes;

  if (!Array.isArray(source)) return [];

  return source.map(qrCode => ({
    title: qrCode.title || '',
    image_url: qrCode.image_url || qrCode.imageUrl || ''
  }));
};

const cleanQrCodesForSave = (qrCodes: EventQrCodeForm[]) => {
  return qrCodes
    .map(qrCode => ({
      title: qrCode.title.trim(),
      image_url: qrCode.image_url.trim()
    }))
    .filter(qrCode => qrCode.title || qrCode.image_url);
};

const shopTabs = ['shop', 'shop-orders', 'shop-caps', 'shop-stats'] as const;
const adminTabs = [...shopTabs, 'bands', 'venues', 'events', 'rehearsal_rooms', 'spots', 'releases', 'players', 'posts', 'review', 'community', 'accounts', 'app-users', 'traffic','sms','safety','sessions','assets', 'settings'] as const;
type AdminTab = typeof adminTabs[number];
const isShopTab = (tab: AdminTab): tab is typeof shopTabs[number] => shopTabs.some(item => item === tab);
const labelEditorTabs: AdminTab[] = ['bands', 'events'];

const adminNavGroups = [
  { label: 'mapRecords', items: [
    { tab: 'bands', label: 'manageBands', icon: Music },
    { tab: 'venues', label: 'manageVenues', icon: MapPin },
    { tab: 'rehearsal_rooms', label: 'manageRehearsalRooms', icon: Mic2 },
    { tab: 'spots', label: 'manageSpots', icon: Coffee },
    { tab: 'events', label: 'manageEvents', icon: Calendar },
  ] },
  { label: 'musicContent', items: [
    { tab: 'releases', label: 'releases', icon: LibraryBig },
    { tab: 'players', label: 'albumPlayers', icon: Disc3 },
  ] },
  { label: 'publishingAndReview', items: [
    { tab: 'posts', label: 'contentFeed', icon: Newspaper },
    { tab: 'review', label: 'mapReview', icon: ClipboardCheck },
    { tab: 'community', label: 'communityReview', icon: ShieldCheck },
  ] },
  { label: 'shopGroup', items: [
    { tab: 'shop', label: 'shopItems', icon: ShoppingBag },
    { tab: 'shop-orders', label: 'shopOrders', icon: PackageCheck },
    { tab: 'shop-caps', label: 'shopCaps', icon: Coins },
    { tab: 'shop-stats', label: 'shopStats', icon: ChartNoAxesCombined },
  ] },
  { label: 'permissions', items: [
    { tab: 'app-users', label: 'appUsers', icon: ContactRound },
    { tab: 'accounts', label: 'manageAccounts', icon: Users },
  ] },
  { label: 'administration', items: [
    { tab: 'assets', label: 'imageAssets', icon: ImageIcon },
    { tab: 'settings', label: 'settings', icon: KeyRound },
  ] },
  { label:'metrics',items:[
    {tab:'traffic',label:'traffic',icon:ChartColumn},
    {tab:'sms',label:'sms',icon:MessageSquare},
    {tab:'safety',label:'safety',icon:Shield},
    {tab:'sessions',label:'sessions',icon:KeyRound},
  ] },
] as const;

const accountStateStyle: Record<string, string> = {
  active: 'bg-emerald-400/10 text-emerald-300',
  pending: 'bg-amber-400/10 text-amber-200',
  disabled: 'bg-red-400/10 text-red-200',
};

const compactInputClass = "bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs w-full text-white placeholder:text-gray-600 focus:outline-none focus:border-[#ff4e00]";
const emptyBandIds: string[] = [];

function EventBandPicker({ bands, selected, searchLabel, addLabel, query, setQuery, onAdd }: {
  bands: { band_id: string; name: string; name_zh?: string }[];
  selected: string[];
  searchLabel: string;
  addLabel: string;
  query: string;
  setQuery: (value: string) => void;
  onAdd: (id: string) => void;
}) {
  const term = query.trim().toLowerCase();
  // A tour has a selector for each stop. Reuse the native options across
  // unrelated form edits, while keeping the entire catalogue searchable.
  const { options, suggestions } = useMemo(() => {
    const hidden = new Set(selected);
    const matches = bands.filter(band => !hidden.has(band.band_id) &&
      (!term || [band.band_id, band.name, band.name_zh].some(value => value?.toLowerCase().includes(term))));
    return {
      suggestions: term ? matches.slice(0, 8) : [],
      options: matches.map(band => (
        <option key={band.band_id} value={band.band_id}>{band.name_zh || band.name} ({band.band_id})</option>
      )),
    };
  }, [bands, selected, term]);

  const add = (id: string) => {
    if (!id || selected.includes(id)) return;
    onAdd(id);
    setQuery('');
  };

  return <>
    <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(180px,0.5fr)] gap-2">
      <input value={query} onChange={e => setQuery(e.target.value)} placeholder={searchLabel} className={compactInputClass} />
      <select value="" onChange={e => add(e.target.value)} className={compactInputClass}>
        <option value="">{addLabel}</option>
        {options}
      </select>
    </div>
    {suggestions.length > 0 && (
      <div className="flex flex-wrap gap-2">
        {suggestions.map(band => (
          <button key={band.band_id} type="button" onClick={() => add(band.band_id)}
            className="text-xs rounded-full border border-white/10 bg-white/5 px-3 py-1 text-gray-300 hover:bg-white/10 hover:text-white transition-colors">
            {band.name_zh || band.name}
          </button>
        ))}
      </div>
    )}
  </>;
}

const labelClass = "block text-xs font-medium uppercase tracking-wide text-gray-400";
const emptyAssetSummary: ImageAssetSummary = { totalCount: 0, totalSize: 0, usedCount: 0, unusedCount: 0, unusedSize: 0 };
const sourceImageMaxBytes = 8 * 1024 * 1024;
const unsupportedImageTypes = new Set(['image/svg+xml', 'image/gif']);

const adminCopy: Record<AdminLanguage, Record<string, string>> = {
  zh: {
    language: '中文',
    singleEvent: '单场演出',
    tourEvent: '多站巡演',
    eventType: '演出类型',
    eventInfo: '演出信息',
    tourStops: '巡演站点',
    addStop: '增加站点',
    stopName: '站点名称',
    stopId: '上传目录 ID',
    dateTime: '演出时间',
    venue: '演出场地',
    venueHint: '选择场地后自动使用场地库城市与地址',
    priceText: '票价 / 时间说明',
    tickets: '购票链接',
    addTicket: '增加购票',
    recapPhotos: '回顾照片',
    addPhoto: '增加照片',
    recapVideo: 'B站回顾视频',
    mainLineup: '演出阵容',
    noMainLineup: '尚未选择演出阵容。',
    addBand: '+ 添加乐队',
    searchBand: '搜索乐队名称 / ID...',
    autoDate: '自动日期',
    autoLocation: '自动地点',
    autoAddress: '自动地址',
    autoEmpty: '将由演出时间与场地自动生成',
    singleHelp: '适合只有一站的专场、联合演出或活动。前台会按单场信息展示，不出现巡演站点样式。',
    tourHelp: '适合多城市或多场次巡演。每一站可以独立配置场地、阵容、票务与回顾。',
    slug: '链接标识',
    eventTitle: '活动标题',
    label: '厂牌（可选）',
    status: '状态',
    legacyTicketUrl: '旧购票链接',
    optional: '可选',
    setActive: '设为首页主推演出',
    eventDescription: '活动介绍',
    introduction: '介绍',
    photoTitle: '照片标题',
    caption: '照片说明',
    photoImageUrl: '照片图片 URL',
    videoTitle: '视频标题',
    bilibiliUrl: 'B站链接',
    qrCodes: '二维码',
    addQr: '增加二维码',
    qrTitlePlaceholder: '标题（例如：厂牌微信 / 乐队微信）',
    qrImageUrl: '二维码图片 URL',
    eventJson: '演出 JSON',
    generate: '生成',
    apply: '应用',
    eventJsonPlaceholder: '在这里粘贴演出 JSON，然后点击应用。',
    imageMax: '图片（自动压缩，上传上限 300KB）',
    uploadFile: '上传文件',
    imageUrl: '图片 URL',
    chooseExisting: '选择已有图片',
    imageUrlPlaceholder: '输入图片 URL（例如 https://...）',
    eventJsonApplied: '演出 JSON 已应用',
    invalidJson: 'JSON 格式无效',
    sourceImageTooLarge: '源图片不能超过 8MB',
    compressedImageTooLarge: '图片压缩后仍超过 300KB，请换一张更小的图',
    imageCompressed: '图片已压缩至',
    unsupportedImageType: '暂不支持 SVG 或 GIF，请上传 JPG、PNG 或 WebP',
    adminConsole: '管理后台',
    shopGroup: '福利与商店', shopItems: '商品管理', shopOrders: '兑换订单', shopCaps: '瓶盖管理', shopStats: '福利数据',
    labelWorkspace: '厂牌工作台',
    mapRecords: '地图资料',
    musicContent: '音乐内容',
    publishingAndReview: '内容与审核',
    administration: '后台设置',metrics:'数据与监控',traffic:'访问概览',sms:'短信与认证',safety:'内容安全',sessions:'登录与设备',
    recordBasics: '基础资料',
    recordDetails: '详细信息',
    recordImage: '展示图片',
    savingRecord: '保存中…',
    saveChanges: '保存更改',
    searchAccounts: '搜索账号、关联资料或联系方式',
    noRecords: '没有找到条目。',
    delete: '删除',
    confirmDeleteRecord: '确认删除',
    actions: '操作',
    labelAccount: '厂牌账号',
    artistAccount: '艺人账号',
    active: '启用',
    pending: '待确认',
    disabled: '停用',
    featuredRecord: '置顶',
    releases: '发行作品',
    albumPlayers: '专辑播放器',
    contentFeed: '内容流',
    mapReview: '地图审核',
    communityReview: '社区审核',
    manageBands: '管理乐队',
    manageVenues: '管理场地',
    manageRehearsalRooms: '管理排练室',
    manageSpots: '管理地点',
    manageEvents: '管理演出',
    permissions:'账号与权限', manageAccounts: '厂牌与艺人',
    appUsers: '用户与角色',
    imageAssets: '图片资源',
    settings: '设置',
    changePassword: '修改密码',
    currentPassword: '当前密码',
    newPassword: '新密码',
    confirmNewPassword: '确认新密码',
    updatePassword: '更新密码',
    addNew: '新增',
    edit: '编辑',
    current: '当前',
    bulkImport: '批量导入',
    province: '省份',
    city: '城市',
    selectProvince: '选择省份',
    selectCity: '选择城市',
    band: '乐队',
    venueEntity: '场地',
    eventEntity: '演出',
    rehearsalRoom: '排练室',
    account: '账号',
    spot: '地点',
    bandId: '乐队 ID',
    venueId: '场地 ID',
    roomId: '排练室 ID',
    spotId: '地点 ID',
    accountType: '账号类型',
    username: '登录名',
    initialPassword: '设置初始密码',
    newPasswordKeep: '重置密码（留空不修改）',
    displayName: '显示名称',
    logo: '标志（建议方形，自动压缩）',
    pasteLogoUrl: '或粘贴标志 URL',
    linkedEntityId: '关联艺人或厂牌 ID',
    contactPerson: '联系人',
    contactInfo: '联系方式',
    contactType: '联系方式类型',
    notes: '备注',
    notesPlaceholder: '申请来源、需管理的艺人、内部备注等',
    name: '名称',
    chineseName: '中文名',
    subtitleName: '副标题 / English name',
    primaryChineseName: '主标题 / 中文名',
    genre: '风格',
    neteaseUrl: '网易云链接',
    xiaohongshuUrl: '小红书链接',
    address: '地址',
    capacity: '容量',
    ticketUrl: '购票链接',
    equipment: '设备',
    priceInfo: '价格信息',
    type: '类型',
    businessHours: '营业时间',
    socialUrl: '社交链接',
    update: '更新',
    add: '添加',
    cancel: '取消',
    search: '搜索...',
    loading: '加载中...'
  },
  en: {
    language: 'English',
    singleEvent: 'Single Show',
    tourEvent: 'Tour',
    eventType: 'Event Type',
    eventInfo: 'Show Details',
    tourStops: 'Tour Stops',
    addStop: 'Add Stop',
    stopName: 'Stop Name',
    stopId: 'Upload Folder ID',
    dateTime: 'Date & Time',
    venue: 'Venue',
    venueHint: 'Venue city and address are pulled from the venue database.',
    priceText: 'Price / Time Notes',
    tickets: 'Tickets',
    addTicket: 'Add Ticket',
    recapPhotos: 'Recap Photos',
    addPhoto: 'Add Photo',
    recapVideo: 'Bilibili Recap Video',
    mainLineup: 'Lineup',
    noMainLineup: 'No main lineup bands selected.',
    addBand: '+ Add Band',
    searchBand: 'Search band by name / ID...',
    autoDate: 'Auto Date',
    autoLocation: 'Auto Location',
    autoAddress: 'Auto Address',
    autoEmpty: 'Generated from show time and venue',
    singleHelp: 'For one-off shows, showcases, and single-city events. The public page will avoid tour-style stop layouts.',
    tourHelp: 'For multi-city or multi-show tours. Each stop can have its own venue, lineup, tickets, and recap.',
    slug: 'Slug',
    eventTitle: 'Event Title',
    label: 'Label (optional)',
    status: 'Status',
    legacyTicketUrl: 'Legacy Ticket URL',
    optional: 'Optional',
    setActive: 'Set as Active Featured Event',
    eventDescription: 'Event Description',
    introduction: 'Introduction',
    photoTitle: 'Photo Title',
    caption: 'Caption',
    photoImageUrl: 'Photo Image URL',
    videoTitle: 'Video Title',
    bilibiliUrl: 'Bilibili URL',
    qrCodes: 'QR Codes',
    addQr: 'Add QR',
    qrTitlePlaceholder: 'Title (e.g. Label WeChat / Band WeChat)',
    qrImageUrl: 'QR Image URL',
    eventJson: 'Event JSON',
    generate: 'Generate',
    apply: 'Apply',
    eventJsonPlaceholder: 'Paste event JSON here, then click Apply.',
    imageMax: 'Image (auto-compressed, 300KB upload limit)',
    uploadFile: 'Upload File',
    imageUrl: 'Image URL',
    chooseExisting: 'Choose Existing',
    imageUrlPlaceholder: 'Enter Image URL (e.g. https://...)',
    eventJsonApplied: 'Event JSON applied',
    invalidJson: 'Invalid JSON',
    sourceImageTooLarge: 'Source image must be under 8MB',
    compressedImageTooLarge: 'Image is still over 300KB after compression; please choose a smaller image',
    imageCompressed: 'Image compressed to',
    unsupportedImageType: 'SVG and GIF uploads are not supported. Please upload JPG, PNG, or WebP',
    adminConsole: 'Admin Console',
    shopGroup: 'Rewards & shop', shopItems: 'Products', shopOrders: 'Redemptions', shopCaps: 'Bottle caps', shopStats: 'Reward insights',
    labelWorkspace: 'Label Workspace',
    mapRecords: 'Map Records',
    musicContent: 'Music',
    publishingAndReview: 'Content & Review',
    administration: 'Administration',metrics:'Analytics',traffic:'Traffic',sms:'SMS verification',safety:'Content Safety',sessions:'Sessions',
    recordBasics: 'Basic Information',
    recordDetails: 'Details',
    recordImage: 'Display Image',
    savingRecord: 'Saving…',
    saveChanges: 'Save Changes',
    searchAccounts: 'Search accounts and contacts',
    noRecords: 'No records found.',
    delete: 'Delete',
    confirmDeleteRecord: 'Confirm delete',
    actions: 'Actions',
    labelAccount: 'Label',
    artistAccount: 'Artist',
    active: 'Active',
    pending: 'Pending',
    disabled: 'Disabled',
    featuredRecord: 'Featured',
    releases: 'Releases',
    albumPlayers: 'Album Players',
    contentFeed: 'Content Feed',
    mapReview: 'Map Review',
    communityReview: 'Moderation',
    manageBands: 'Manage Bands',
    manageVenues: 'Manage Venues',
    manageRehearsalRooms: 'Manage Rehearsal Rooms',
    manageSpots: 'Manage Spots',
    manageEvents: 'Manage Events',
    permissions:'Accounts & access', manageAccounts: 'Labels and artists',
    appUsers: 'Users and roles',
    imageAssets: 'Image Assets',
    settings: 'Settings',
    changePassword: 'Change Password',
    currentPassword: 'Current Password',
    newPassword: 'New Password',
    confirmNewPassword: 'Confirm New Password',
    updatePassword: 'Update Password',
    addNew: 'Add New',
    edit: 'Edit',
    current: 'Current',
    bulkImport: 'Bulk Import',
    province: 'Province',
    city: 'City',
    selectProvince: 'Select Province',
    selectCity: 'Select City',
    band: 'Band',
    venueEntity: 'Venue',
    eventEntity: 'Event',
    rehearsalRoom: 'Rehearsal Room',
    account: 'Account',
    spot: 'Spot',
    bandId: 'Band ID',
    venueId: 'Venue ID',
    roomId: 'Room ID',
    spotId: 'Spot ID',
    accountType: 'Account Type',
    username: 'Username',
    initialPassword: 'Set Initial Password',
    newPasswordKeep: 'Reset Password (leave blank to keep current)',
    displayName: 'Display Name',
    logo: 'Logo (square recommended, auto-compressed)',
    pasteLogoUrl: 'Or paste logo URL',
    linkedEntityId: 'Linked Entity ID',
    contactPerson: 'Contact Person',
    contactInfo: 'Contact Info',
    contactType: 'Contact Type',
    notes: 'Notes',
    notesPlaceholder: 'Application source, managed artists, internal notes, etc.',
    name: 'Name',
    chineseName: 'Chinese Name',
    subtitleName: 'Subtitle / English name',
    primaryChineseName: 'Primary / Chinese name',
    genre: 'Genre',
    neteaseUrl: 'NetEase URL',
    xiaohongshuUrl: 'Xiaohongshu URL',
    address: 'Address',
    capacity: 'Capacity',
    ticketUrl: 'Ticket URL',
    equipment: 'Equipment',
    priceInfo: 'Price Info',
    type: 'Type',
    businessHours: 'Business Hours',
    socialUrl: 'Social URL',
    update: 'Update',
    add: 'Add',
    cancel: 'Cancel',
    search: 'Search...',
    loading: 'Loading...'
  }
};

function Field({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block space-y-1.5 ${className}`}>
      <span className={labelClass}>{label}</span>
      {children}
    </label>
  );
}

export default function AdminPage({ labelWorkspace = false }: { labelWorkspace?: boolean }) {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const requestedEdit = searchParams.get('edit');
  const editableTabs = labelWorkspace ? labelEditorTabs : adminTabs;
  const routeTab = editableTabs.find(tab => tab === requestedTab) ?? 'bands';
  const autoEditKeyRef = useRef('');
  const { adminToken: token, appToken, user: currentUser } = useSession();
  const pendingList = useRef<AbortController | null>(null);
  const visibleTab = useRef<AdminTab | null>(null);
  const [bands, setBands] = useState<any[]>([]);
  const savedDirectory = useRef<Record<string, unknown>>({});
  const savedBandLinks = useRef<CatalogLink[]>([]);
  const savedEventActs = useRef(new Set<string>());
  const [venues, setVenues] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [rehearsalRooms, setRehearsalRooms] = useState<any[]>([]);
  const [spots, setSpots] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [loading, setLoading] = useState(routeTab === 'events' && !!requestedEdit);
  const [activeTab, setActiveTab] = useState<AdminTab>(routeTab);
  const [isAdminNavOpen, setIsAdminNavOpen] = useState(false);
  const recordFormRef = useRef<HTMLElement>(null);
  const accountDialogRef = useRef<HTMLDialogElement>(null);
  const [accountEditorOpen, setAccountEditorOpen] = useState(false);
  const [savingForm, setSavingForm] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const formEpoch = useRef(0);
  const uploadController = useRef<AbortController | null>(null);
  useEffect(() => () => {
    formEpoch.current++;
    uploadController.current?.abort();
  }, []);
  const beginRecord = () => {
    formEpoch.current++;
    uploadController.current?.abort();
    uploadController.current = null;
    setImageAssetPicker(null);
    setBulkImportModal(null);
    setUploadingImage(false);
    setSavingForm(false);
  };

  const [locations, setLocations] = useState<any[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [message, setMessage] = useState<{text: string, type: 'error' | 'success'} | null>(null);
  const [imageInputType, setImageInputType] = useState<'upload' | 'url'>('upload');
  const [contactType, setContactType] = useState<keyof typeof contactMethods | ''>('');
  const [contactValue, setContactValue] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ oldPassword: '', newPassword: '', confirmPassword: '' });
  const [searchQuery, setSearchQuery] = useState('');
  const [BulkImportModal, setBulkImportModal] = useState<typeof import('../components/BulkImportModal').default | null>(null);
  const [loadingImport, setLoadingImport] = useState(false);
  const [eventJsonInput, setEventJsonInput] = useState('');
  const studioMedia = useResource<{reclaimable:number;protectedDrafts:number;bytes:number}>(activeTab==="assets" ? "/api/admin/studio-media" : null,token);
  const [imageAssets, setImageAssets] = useState<ImageAsset[]>([]);
  const [imageAssetSummary, setImageAssetSummary] = useState<ImageAssetSummary>(emptyAssetSummary);
  const [assetFilter, setAssetFilter] = useState<'all' | 'unused'>('all');
  const [imageAssetPicker, setImageAssetPicker] = useState<null | { onSelect: (url: string) => void }>(null);
  const [confirmDeleteAssetUrl, setConfirmDeleteAssetUrl] = useState<string | null>(null);
  const [lineupDay, setLineupDay] = useState(0);
  const [lineupBandQuery, setLineupBandQuery] = useState('');
  const [adminLanguage, setAdminLanguage] = useState<AdminLanguage>(() => (localStorage.getItem('adminLanguage') === 'en' ? 'en' : 'zh'));
  const [eventMode, setEventModeState] = useState<EventMode>('single');
  const t = (key: string) => adminCopy[adminLanguage][key] || key;
  const isAdmin = currentUser?.role === 'admin';
  const isLabelEditor = currentUser?.role === 'label';
  const canAccess = labelWorkspace ? isLabelEditor : isAdmin;

  const showMessage = (text: string, type: 'error' | 'success' = 'error') => {
    setMessage({ text, type });
  };
  const openImport = async () => {
    const epoch = formEpoch.current;
    setLoadingImport(true);
    try {
      const { default: Modal } = await import('../components/BulkImportModal');
      if (formEpoch.current === epoch && visibleTab.current === activeTab) setBulkImportModal(() => Modal);
    } catch {
      if (formEpoch.current === epoch) showMessage(adminLanguage === 'zh' ? '导入工具加载失败，请重试' : 'Unable to load import tool. Please retry.');
    } finally {
      setLoadingImport(false);
    }
  };
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 3000);
    return () => window.clearTimeout(timer);
  }, [message]);

  // Form state
  const [isEditing, setIsEditing] = useState(false);
  const [currentId, setCurrentId] = useState<number | null>(null);
  const [bandHub, setBandHub] = useState<{ id: number | null; slug: string; savedSlug: string; links: CatalogLink[]; linksEdited: boolean }>({
    id: null, slug: '', savedSlug: '', links: [], linksEdited: false,
  });
  const [bandHubError, setBandHubError] = useState('');
  const [bandHubRetry, setBandHubRetry] = useState(0);
  const bandHubReady = currentId === bandHub.id;
  useEffect(() => {
    if (activeTab !== 'bands' || !isAdmin || !token || currentId == null) return;
    const controller = new AbortController();
    setBandHubError('');
    catalogRequest<{ band: BandHub; links: CatalogLink[] }>(`/api/admin/music-catalog/bands/${currentId}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    }).then(data => {
      if (controller.signal.aborted) return;
      const slug = data.band.slug === String(currentId) ? '' : data.band.slug;
      savedBandLinks.current = data.links;
      setBandHub({ id: currentId, slug, savedSlug: slug, links: data.links, linksEdited: false });
    }).catch(error => {
      if (!controller.signal.aborted) setBandHubError(error.message);
    });
    return () => controller.abort();
  }, [activeTab, isAdmin, token, currentId, bandHubRetry]);

  const [formData, setFormData] = useState({
    province_id: '',
    province_zh: '',
    city_id: '',
    city_zh: '',
    // Band specific
    band_id: '',
    genre: '',
    netease_url: '',
    xiaohongshu_url: '',
    label_account_id: '',
    // Account specific
    membersOnly: true,
    account_type: 'artist',
    username: '',
    password: '',
    display_name: '',
    logo_url: '',
    contact_name: '',
    linked_entity_id: '',
    notes: '',
    // Venue specific
    venue_id: '',
    address: '',
    capacity: '',
    ticket_url: '',
    // Rehearsal Room specific
    room_id: '',
    equipment: '',
    price_info: '',
    // Spot specific
    spot_id: '',
    type: '',
    business_hours: '',
    social_url: '',
    // Event specific
    slug: '',
    title: '',
    date_str: '',
    location: '',
    organizer: '',
    status: 'on_sale',
    is_active: false,
    lineup: [] as { day: string, bandIds: string[] }[],
    stops: [createEmptyStop(0, 'single')] as EventStopForm[],
    qr_codes: [] as EventQrCodeForm[],
    // Common
    name: '',
    name_zh: '',
    intro: '',
    image_url: '',
    contact_info: ''
  });

  // Derived options for dropdowns
  const provinces = locations;
  const selectedProvince = provinces.find(p => p.en === formData.province_id);
  const cities = selectedProvince ? selectedProvince.cities : [];

  const needsRegions = canAccess && ['bands', 'venues', 'events', 'rehearsal_rooms', 'spots'].includes(activeTab);
  useEffect(() => {
    if (!needsRegions || locations.length) return;
    const controller = new AbortController();
    fetch('/provincecity.json', { signal: controller.signal })
      .then(res => res.json())
      .then(data => {
        if (!controller.signal.aborted && Array.isArray(data?.['地区'])) setLocations(data['地区']);
      })
      .catch(() => { if (!controller.signal.aborted) showMessage('地区列表加载失败，请刷新后再编辑'); });
    return () => controller.abort();
  }, [needsRegions, locations.length]);

  useEffect(() => {
    localStorage.setItem('adminLanguage', adminLanguage);
  }, [adminLanguage]);

  useEffect(() => {
    visibleTab.current = activeTab;
    if (token && canAccess) void fetchData();
    return () => {
      visibleTab.current = null;
      pendingList.current?.abort();
    };
  }, [token, canAccess, activeTab]);

  useEffect(() => {
    if (!isLabelEditor || !currentUser?.accountId || isEditing) return;
    setFormData(prev => prev.label_account_id ? prev : {
      ...prev,
      label_account_id: String(currentUser.accountId)
    });
  }, [isLabelEditor, currentUser?.accountId, isEditing]);

  const handleLogout = () => {
    if (localStorage.getItem('adminToken') !== token) return;
    changeSession();
  };

  const fetchData = async () => {
    if (visibleTab.current !== activeTab) return;
    pendingList.current?.abort();
    if ([...shopTabs, 'players', 'releases', 'review', 'community', 'posts', 'app-users','traffic','sms','safety','sessions', 'settings'].includes(activeTab)) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    pendingList.current = controller;
    const { signal } = controller;

    const read = async (path: string, authenticated = false) => {
      const res = await fetch('/api/' + path, {
        signal, headers: authenticated ? { Authorization: `Bearer ${token}` } : undefined
      });
      if (!signal.aborted && authenticated && res.status === 401) handleLogout();
      if (!res.ok) throw new Error('读取失败，请重试');
      const data = await res.json();
      if (path !== 'admin/assets' && !Array.isArray(data)) throw new Error('数据格式错误');
      return data;
    };

    setLoading(true);
    try {
      if (activeTab === 'assets') {
        if (!isAdmin) return;
        const data = await read('admin/assets', true);
        if (signal.aborted) return;
        setImageAssets(data.assets || []);
        setImageAssetSummary(data.summary || emptyAssetSummary);
      } else if (activeTab === 'events' || activeTab === 'bands') {
        const labelAccount = currentUser?.accountId ? [{
          id: currentUser.accountId, account_type: 'label', username: currentUser.username, display_name: currentUser.displayName
        }] : [];
        const [bandsData, accountsData, eventsData, venuesData] = await Promise.all([
          read('bands'), isAdmin ? read('accounts', true) : labelAccount,
          activeTab === 'events' ? read('featured_events') : null,
          activeTab === 'events' ? read('venues') : null
        ]);
        if (signal.aborted) return;
        const owned = (items: any[]) => isLabelEditor
          ? items.filter(item => Number(item.label_account_id) === Number(currentUser?.accountId)) : items;
        setBands(owned(bandsData));
        setAccounts(accountsData);
        if (eventsData && venuesData) {
          setEvents(owned(eventsData));
          setVenues(venuesData);
        }
      } else {
        const data = await read(activeTab, activeTab === 'accounts');
        if (signal.aborted) return;
        if (activeTab === 'venues') setVenues(data);
        if (activeTab === 'rehearsal_rooms') setRehearsalRooms(data);
        if (activeTab === 'accounts') setAccounts(data);
        if (activeTab === 'spots') setSpots(data);
      }
    } catch (error) {
      if (!signal.aborted) showMessage(error instanceof Error ? error.message : '读取失败，请重试');
    } finally {
      if (pendingList.current === controller) {
        pendingList.current = null;
        if (!signal.aborted) setLoading(false);
      }
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (changingPassword || localStorage.getItem('adminToken') !== token) return;
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      showMessage(adminLanguage === 'zh' ? '两次输入的新密码不一致' : 'New passwords do not match', 'error');
      return;
    }
    setChangingPassword(true);
    try {
      const personal = !!currentUser?.id && !!appToken;
      const res = await fetch(personal ? '/api/auth/password/change' : '/api/admin/password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${personal ? appToken : token}`
        },
        body: JSON.stringify({
          [personal ? 'currentPassword' : 'oldPassword']: passwordForm.oldPassword,
          newPassword: passwordForm.newPassword
        })
      });
      if (res.ok) {
        showMessage(adminLanguage === 'zh' ? '密码已更新' : 'Password updated successfully', 'success');
        setPasswordForm({ oldPassword: '', newPassword: '', confirmPassword: '' });
      } else {
        const data = await res.json();
        showMessage(data.error || 'Failed to update password', 'error');
      }
    } catch (err) {
      showMessage(adminLanguage === 'zh' ? '网络异常，请核对结果后重试' : 'Network error', 'error');
    } finally {
      setChangingPassword(false);
    }
  };

  const uploadImageFile = async (file: File, signal: AbortSignal, options?: { eventCategory?: 'poster' | 'qr' | 'recap'; stopId?: string }) => {
    if (unsupportedImageTypes.has(file.type)) {
      showMessage(t('unsupportedImageType'), 'error');
      return null;
    }

    if (file.size > sourceImageMaxBytes) {
      showMessage(t('sourceImageTooLarge'), 'error');
      return null;
    }

    const fileToUpload = await compressImageForUpload(file, uploadLimitBytes).catch(err => {showMessage(err.message,'error');return null;});
    if (!fileToUpload) return null;
    if (signal.aborted || localStorage.getItem('adminToken') !== token) return null;
    if (fileToUpload.size > uploadLimitBytes) {
      showMessage(t('compressedImageTooLarge'), 'error');
      return null;
    }

    if (fileToUpload !== file) {
      showMessage(`${t('imageCompressed')} ${formatBytes(fileToUpload.size)}`, 'success');
    }

    const uploadData = new FormData();
    uploadData.append('image', fileToUpload);

    const endpoint = options?.eventCategory
      ? `/api/events/${encodeURIComponent(slugifySegment(formData.slug, 'untitled-event'))}/upload/${options.eventCategory}${options.stopId ? `/${encodeURIComponent(slugifySegment(options.stopId, 'general'))}` : ''}`
      : '/api/upload';

    const res = await fetch(endpoint, {
      method: 'POST', signal,
      headers: {
        'Authorization': `Bearer ${token}`
      },
      body: uploadData
    });
    if (signal.aborted) return null;

    if (res.status === 401 || res.status === 403) {
      handleLogout();
      showMessage('登录已过期，请重新登录', 'error');
      return null;
    }

    const data = await res.json();
    if (!res.ok) {
      showMessage(data.error || 'Failed to upload image');
      return null;
    }

    return data.url as string;
  };

  const openImageAssetPicker = (onSelect: (url: string) => void) => {
    if (!uploadingImage && !savingForm) setImageAssetPicker({ onSelect });
  };

  const handleDeleteUnusedAsset = async (asset: ImageAsset) => {
    try {
      const res = await fetch('/api/admin/assets', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ url: asset.url })
      });

      if (res.status === 401 || res.status === 403) {
        handleLogout();
        showMessage('登录已过期，请重新登录', 'error');
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        showMessage(data.error || 'Failed to delete image asset');
        if (res.status === 409) fetchData();
        return;
      }

      setConfirmDeleteAssetUrl(null);
      showMessage('Image asset deleted', 'success');
      fetchData();
    } catch (err) {
      showMessage('Network error');
    }
  };

  const attachImage = async (
    input: HTMLInputElement, onSuccess: (url: string) => void,
    eventCategory?: 'poster' | 'qr' | 'recap', stopId?: string
  ) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file || uploadController.current || savingForm) return;
    if (eventCategory && !formData.slug.trim()) {
      showMessage(adminLanguage === 'zh' ? '上传前请先填写演出链接名。' : 'Set the event slug before uploading.');
      return;
    }
    const controller = new AbortController();
    uploadController.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 60000);
    setUploadingImage(true);
    try {
      showMessage(adminLanguage === 'zh' ? '正在上传图片…' : 'Uploading image…', 'success');
      const url = await uploadImageFile(file, controller.signal, { eventCategory, stopId });
      if (uploadController.current !== controller) return;
      if (controller.signal.aborted) throw new Error();
      if (url) {
        onSuccess(url);
        showMessage(adminLanguage === 'zh' ? '图片已上传' : 'Image uploaded', 'success');
      }
    } catch {
      if (uploadController.current === controller) showMessage(adminLanguage === 'zh' ? '图片上传未完成，请检查网络。' : 'Upload failed. Check your connection.');
    } finally {
      window.clearTimeout(timeout);
      if (uploadController.current === controller) {
        uploadController.current = null;
        setUploadingImage(false);
      }
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) =>
    attachImage(e.currentTarget, url => setFormData(prev => ({ ...prev, image_url: url })), activeTab === 'events' ? 'poster' : undefined);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) =>
    attachImage(e.currentTarget, url => setFormData(prev => ({ ...prev, logo_url: url })));

  // Removing an unsaved reference must not delete a file selected from the shared library.
  const handleRemoveLogo = () => setFormData(prev => ({ ...prev, logo_url: '' }));
  const handleRemoveImage = () => setFormData(prev => ({ ...prev, image_url: '' }));

  const handleProvinceChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const provId = e.target.value;
    const prov = provinces.find(p => p.en === provId);
    setFormData({
      ...formData,
      province_id: provId,
      province_zh: prov ? prov.zh : '',
      city_id: '',
      city_zh: ''
    });
  };

  const handleCityChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const cityId = e.target.value;
    const city = cities.find(c => c.en === cityId);
    setFormData({
      ...formData,
      city_id: cityId,
      city_zh: city ? city.zh : ''
    });
  };

  const getEventJsonPayload = (source = formData) => {
    return {
      slug: source.slug,
      title: source.title,
      description: source.intro,
      image_url: source.image_url,
      ticket_url: source.ticket_url,
      organizer: source.organizer,
      label_account_id: source.label_account_id,
      status: source.status,
      is_active: source.is_active,
      lineup: saveLineup(source.lineup,cleanEventStopsForSave(source.stops)),
      stops: cleanEventStopsForSave(source.stops),
      qr_codes: cleanQrCodesForSave(source.qr_codes)
    };
  };

  const refreshEventJson = () => {
    setEventJsonInput(JSON.stringify(getEventJsonPayload(), null, 2));
  };

  const applyEventJson = () => {
    try {
      const parsed = JSON.parse(eventJsonInput);
      const nextStops = normalizeStopsForForm(parsed.stops);
      const lineup = Array.isArray(parsed.lineup) ? parsed.lineup.map((day: any) => ({
        stopId: day.stopId, day: day.day || '全站阵容',
        bandIds: eventBandIds(day.bandIds)
      })) : [];
      setLineupDay(0);
      setLineupBandQuery('');
      setEventModeState(nextStops.length > 1 ? 'tour' : 'single');
      setFormData(prev => ({
        ...prev,
        slug: parsed.slug || '',
        title: parsed.title || '',
        date_str: parsed.date_str || '',
        location: parsed.location || '',
        address: parsed.address || '',
        intro: parsed.description || parsed.intro || '',
        image_url: parsed.image_url || '',
        ticket_url: parsed.ticket_url || '',
        organizer: parsed.organizer || '',
        label_account_id: parsed.label_account_id || '',
        status: parsed.status || 'on_sale',
        is_active: isFeaturedEvent(parsed.is_active),
        lineup: splitLineup(lineup,nextStops),
        stops: nextStops.length ? nextStops : [createEmptyStop(0, 'single')],
        qr_codes: normalizeQrCodesForForm(parsed.qr_codes || parsed.qrCodes)
      }));
      setImageInputType(parsed.image_url && !parsed.image_url.startsWith('/uploads/') ? 'url' : 'upload');
      showMessage(t('eventJsonApplied'), 'success');
    } catch (err) {
      showMessage(t('invalidJson'));
    }
  };

  const updateStop = (index: number, patch: Partial<EventStopForm>) => {
    const nextStops = [...formData.stops];
    nextStops[index] = { ...nextStops[index], ...patch };
    setFormData({ ...formData, stops: nextStops });
  };

  const updateTicket = (stopIndex: number, ticketIndex: number, patch: Partial<EventTicketForm>) => {
    const nextStops = [...formData.stops];
    const tickets = [...nextStops[stopIndex].tickets];
    tickets[ticketIndex] = { ...tickets[ticketIndex], ...patch };
    nextStops[stopIndex] = { ...nextStops[stopIndex], tickets };
    setFormData({ ...formData, stops: nextStops });
  };

  const updateQrCode = (index: number, patch: Partial<EventQrCodeForm>) => {
    setFormData(prev => ({
      ...prev,
      qr_codes: prev.qr_codes.map((qr, i) => i === index ? { ...qr, ...patch } : qr)
    }));
  };

  const updateRecapPhoto = (stopIndex: number, photoIndex: number, patch: Partial<EventRecapPhotoForm>) => {
    setFormData(prev => ({
      ...prev,
      stops: prev.stops.map((stop, i) => i !== stopIndex ? stop : {
        ...stop,
        recap_photos: stop.recap_photos.map((photo, j) => j === photoIndex ? { ...photo, ...patch } : photo)
      })
    }));
  };

  const updateRecapVideo = (stopIndex: number, patch: Partial<EventRecapVideoForm>) => {
    const nextStops = [...formData.stops];
    nextStops[stopIndex] = {
      ...nextStops[stopIndex],
      recap_video: { ...nextStops[stopIndex].recap_video, ...patch }
    };
    setFormData({ ...formData, stops: nextStops });
  };

  const handleQrImageUpload = (index: number, e: React.ChangeEvent<HTMLInputElement>) =>
    attachImage(e.currentTarget, url => updateQrCode(index, { image_url: url }), 'qr');

  const handleRecapPhotoUpload = (stopIndex: number, photoIndex: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const stop = formData.stops[stopIndex];
    const stopId = stop.id || stop.label || `stop-${stopIndex + 1}`;
    return attachImage(e.currentTarget, url => updateRecapPhoto(stopIndex, photoIndex, { image_url: url }), 'recap', stopId);
  };

  const removeRecapPhoto = (stopIndex: number, photoIndex: number) => {
    updateStop(stopIndex, { recap_photos: formData.stops[stopIndex].recap_photos.filter((_, i) => i !== photoIndex) });
  };

  const removeQrCode = (index: number) => {
    setFormData(prev => ({ ...prev, qr_codes: prev.qr_codes.filter((_, i) => i !== index) }));
  };

  const recordEndpoint = activeTab === 'events' ? '/api/featured_events' : '/api/' + activeTab;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingForm || uploadingImage || localStorage.getItem('adminToken') !== token) return;
    const epoch = formEpoch.current;
    setSavingForm(true);
    try {
      const url = isEditing ? `${recordEndpoint}/${currentId}` : recordEndpoint;
      const method = isEditing ? 'PUT' : 'POST';
      
      const payload = { ...formData } as any;
      if (activeTab === 'bands') payload.name = payload.name.trim() || payload.name_zh.trim();
      if (activeTab === 'bands' && isLabelEditor && bandHub.linksEdited) {
        try {
          const links = readCatalogLinks(bandHub.links, true, []);
          payload.netease_url = links.find(link => link.platform === "netease")?.url ?? "";
          payload.xiaohongshu_url = links.find(link => link.platform === "xiaohongshu")?.url ?? "";
        } catch (error) {
          showMessage((error as Error).message);
          return;
        }
      }
      if (activeTab === 'bands' && isAdmin) {
        if (!bandHubReady) {
          showMessage('请先加载乐队主页链接。');
          return;
        }
        // The hub editor owns both original URLs. Sending stale copies from the
        // directory form would undo the previous save when only the bio changes.
        delete payload.netease_url;
        delete payload.xiaohongshu_url;
        if (bandHub.linksEdited || bandHub.slug !== bandHub.savedSlug) {
          payload.band_hub = { slug: bandHub.slug, links: bandHub.links };
        }
      }

      if (activeTab === 'accounts') {
        const previous = accounts.find(a => a.id === currentId);
        if (previous?.account_type === 'label' && previous.status === 'active' && payload.status !== 'active') {
          const members = previous.members?.map((m:{name:string;id:number}) => m.name+' #'+m.id).join('、');
          if (!window.confirm(`暂停该厂牌的管理权限？${members ? '涉及成员 ' + members + '。' : ''}记录会保留，重新启用后需要在「用户与角色」逐一复核。`)) return;
        }
        payload.membersOnly=true;
        delete payload.password;
        payload.display_name = payload.display_name || payload.name_zh || payload.name;
        payload.account_type = payload.account_type === 'label' ? 'label' : 'artist';
      } else {
        const existingContact = parseMapContact(formData.contact_info);
        if (existingContact.method !== contactType || existingContact.value !== contactValue) {
          payload.contact_info = contactValue.trim() && contactType ? `${contactType}:${contactValue.trim()}` : '';
        }
        payload.label_account_id = isLabelEditor && currentUser?.accountId ? currentUser.accountId : payload.label_account_id || null;
      }
      if (activeTab === 'venues') {
        payload.capacity = payload.capacity === '' ? null : Number(payload.capacity);
      }
      if (activeTab === 'events') {
        const selectedLabel = accounts.find(account => String(account.id) === String(payload.label_account_id) && account.account_type === 'label');
        payload.organizer = selectedLabel?.display_name ?? payload.organizer;
        payload.stops = payload.stops.length ? payload.stops : [createEmptyStop(0, 'single')];
        const missingVenueStop = payload.stops.find((stop: EventStopForm) => !stop.venue_id || !venues.some(venue => venue.venue_id === stop.venue_id));
        if (missingVenueStop) {
          showMessage(`Invalid venue for stop: ${missingVenueStop.label || 'Unnamed stop'}`);
          return;
        }

        const availableActs = new Set(bands.map(band => String(band.band_id)));
        const unknownBandId = payload.lineup
          .flatMap((day: { bandIds: string[] }) => day.bandIds || [])
          .find((bandId: string) => !availableActs.has(bandId) && !(isLabelEditor && savedEventActs.current.has(bandId)));
        if (unknownBandId) {
          showMessage(`Unknown band ID: ${unknownBandId}`);
          return;
        }

        payload.description = payload.intro;
        Object.assign(payload, buildEventLegacyFields(payload, venues));
        payload.stops = cleanEventStopsForSave(payload.stops);
        if(new Set(payload.stops.map((s:EventStopForm)=>s.id)).size!==payload.stops.length) {
          showMessage('场次标识重复，请区分各站名称');return;
        }
        payload.lineup = saveLineup(payload.lineup,payload.stops);
        payload.qr_codes = cleanQrCodesForSave(payload.qr_codes);
      }

      let requestBody = payload;
      if (isEditing && (activeTab === 'bands' || activeTab === 'venues')) {
        const expectedFields: Record<string,unknown> = {};
        requestBody = {expectedFields};
        for (const [field, before] of Object.entries(savedDirectory.current)) {
          if (!Object.hasOwn(payload, field) || String(before ?? '') === String(payload[field] ?? '')) continue;
          expectedFields[field] = before;
          requestBody[field] = payload[field];
        }
        if (payload.band_hub) {
          requestBody.band_hub = payload.band_hub;
          requestBody.expectedLinks = savedBandLinks.current;
        }
      }

      const res = await adminFetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(requestBody)
      });

      if (epoch !== formEpoch.current) {
        if (res.ok) void fetchData();
        return;
      }
      if (res.status === 401) {
        handleLogout();
        showMessage('登录已过期，请重新登录', 'error');
        return;
      }

      if (res.ok) {
        if (activeTab === 'accounts') {
          setAccountEditorOpen(false);
          resetForm();
        } else {
          if (activeTab === 'bands' || activeTab === 'venues') {
            const saved = await res.json();
            if (epoch !== formEpoch.current) return;
            if (saved.record) handleEdit(saved.record);
            else if (!isEditing) { setCurrentId(Number(saved.id)); setIsEditing(true); }
          } else if (!isEditing) {
            const saved = await res.json();
            if (epoch !== formEpoch.current) return;
            setCurrentId(Number(saved.id));
            setIsEditing(true);
          }
          if (activeTab === 'bands') {
            setBandHubRetry(value => value + 1);
          }
        }
        void fetchData();
        showMessage(adminLanguage === 'zh' ? (isEditing ? '已保存更改' : '已添加') : (isEditing ? 'Updated successfully' : 'Added successfully'), 'success');
      } else {
        const data = await res.json();
        if (epoch === formEpoch.current) showMessage(data.error || 'Failed to save');
      }
    } catch (err) {
      if (epoch === formEpoch.current) showMessage('Network error');
    } finally {
      if (epoch === formEpoch.current) setSavingForm(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (savingForm || uploadingImage || localStorage.getItem('adminToken') !== token) return;
    const epoch = formEpoch.current;
    setSavingForm(true);
    try {
      const res = await adminFetch(`${recordEndpoint}/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (epoch !== formEpoch.current) {
        if (res.ok) void fetchData();
        return;
      }
      if (res.status === 401) {
        handleLogout();
        showMessage('登录已过期，请重新登录', 'error');
        return;
      }

      if (res.ok) {
        if (currentId === id) resetForm();
        else setConfirmDeleteId(null);
        void fetchData();
        showMessage(adminLanguage === 'zh' ? '已删除' : 'Deleted successfully', 'success');
      } else {
        const data = await res.json().catch(() => null);
        if (epoch === formEpoch.current) showMessage(data?.error || 'Failed to delete');
      }
    } catch (err) {
      if (epoch === formEpoch.current) showMessage('Network error');
    } finally {
      if (epoch === formEpoch.current) setSavingForm(false);
    }
  };

  const handleEdit = (item: any) => {
    beginRecord();
    setIsEditing(true);
    setCurrentId(item.id);
    if (activeTab === 'bands' && isLabelEditor) {
      setBandHub({ id: item.id, slug: '', savedSlug: '', links: submissionLinks(item), linksEdited: false });
    }
    
    const contact = parseMapContact(item.contact_info || '');
    setContactType(contact.method);
    setContactValue(contact.value);

    setLineupDay(0);
    setLineupBandQuery('');
    let parsedLineup: { day: string; bandIds: string[] }[] = [];
    if (item.lineup) {
      try {
        parsedLineup = typeof item.lineup === 'string' ? JSON.parse(item.lineup) : item.lineup;
        // If it's already populated with band objects, map it back to just IDs for the form
        parsedLineup = parsedLineup.map((dayObj: any) => ({
          stopId: dayObj.stopId, day: dayObj.day,
          bandIds: eventBandIds(dayObj.bandIds)
        }));
      } catch (e) {
        parsedLineup = [];
      }
    }

    const parsedStops = normalizeStopsForForm(item.stops);
    const parsedQrCodes = normalizeQrCodesForForm(item.qr_codes);
    if (activeTab === 'events') {
      savedEventActs.current = new Set([
        ...parsedLineup.flatMap(day => day.bandIds),
        ...parsedStops.flatMap(stop => stop.guestBandIds)
      ]);
      setEventModeState(parsedStops.length > 1 ? 'tour' : 'single');
    }

    const nextFormData = {
      province_id: item.province_id || '',
      province_zh: item.province_zh || '',
      city_id: item.city_id || '',
      city_zh: item.city_zh || '',
      band_id: item.band_id || '',
      venue_id: item.venue_id || '',
      room_id: item.room_id || '',
      spot_id: item.spot_id || '',
      membersOnly: !!item.membersOnly,
      account_type: item.account_type || 'artist',
      username: item.username || '',
      password: '',
      display_name: item.display_name || '',
      logo_url: item.logo_url || '',
      contact_name: item.contact_name || '',
      linked_entity_id: item.linked_entity_id || '',
      notes: item.notes || '',
      name: item.name || '',
      name_zh: item.name_zh || '',
      genre: item.genre || '',
      type: item.type || '',
      netease_url: item.netease_url || '',
      xiaohongshu_url: item.xiaohongshu_url || '',
      label_account_id: item.label_account_id ? String(item.label_account_id) : item.labelAccountId ? String(item.labelAccountId) : '',
      social_url: item.social_url || '',
      address: item.address || '',
      capacity: item.capacity ? item.capacity.toString() : '',
      equipment: item.equipment || '',
      price_info: item.price_info || '',
      business_hours: item.business_hours || '',
      ticket_url: item.ticket_url || '',
      slug: item.slug || '',
      title: item.title || '',
      date_str: item.date_str || '',
      location: item.location || '',
      organizer: item.organizer || '',
      status: activeTab === 'accounts' ? item.status || 'active' : item.status || 'on_sale',
      is_active: isFeaturedEvent(item.is_active),
      lineup: splitLineup(parsedLineup,parsedStops),
      stops: parsedStops.length ? parsedStops : [createEmptyStop(0, 'single')],
      qr_codes: parsedQrCodes,
      intro: item.intro || item.description || '',
      image_url: item.image_url || '',
      contact_info: item.contact_info || ''
    };

    savedDirectory.current = item;
    setFormData(nextFormData);
    if (activeTab === 'events') {
      setEventJsonInput(JSON.stringify(getEventJsonPayload(nextFormData), null, 2));
    }
    setImageInputType(item.image_url && !item.image_url.startsWith('/uploads/') ? 'url' : 'upload');
  };

  const resetForm = (tab: AdminTab = activeTab) => {
    beginRecord();
    setIsEditing(false);
    setCurrentId(null);
    setBandHub({ id: null, slug: '', savedSlug: '', links: [], linksEdited: false });
    setBandHubError('');
    setContactType('');
    setContactValue('');
    setImageInputType('upload');
    setConfirmDeleteId(null);
    setMessage(null);
    savedEventActs.current.clear();
    setLineupDay(0);
    setLineupBandQuery('');
    setEventModeState('single');
    setFormData({
      province_id: '', province_zh: '', city_id: '', city_zh: '',
      band_id: '', venue_id: '', room_id: '', spot_id: '', name: '', name_zh: '', genre: '', type: '',
      label_account_id: isLabelEditor && currentUser?.accountId ? String(currentUser.accountId) : '',
      membersOnly:true, account_type: 'artist', username: '', password: '', display_name: '', logo_url: '', contact_name: '', linked_entity_id: '', notes: '',
      netease_url: '', xiaohongshu_url: '', social_url: '', ticket_url: '',
      slug: '', title: '', date_str: '', location: '', organizer: '', status: tab === 'accounts' ? 'active' : 'on_sale', is_active: false, lineup: [], stops: [createEmptyStop(0, 'single')], qr_codes: [],
      address: '', capacity: '', equipment: '', price_info: '', business_hours: '', intro: '', image_url: '', contact_info: ''
    });
    setEventJsonInput('');
  };

  useEffect(() => {
    const dialog = accountDialogRef.current;
    if (!dialog) return;
    if (accountEditorOpen && !dialog.open) dialog.showModal();
    if (!accountEditorOpen && dialog.open) dialog.close();
  }, [activeTab, accountEditorOpen]);

  React.useLayoutEffect(() => {
    setIsAdminNavOpen(false);
    setAccountEditorOpen(false);
    autoEditKeyRef.current = '';
    if (activeTab !== routeTab) {
      setSearchQuery('');
      resetForm(routeTab);
      setActiveTab(routeTab);
    }
  }, [routeTab, requestedEdit]);

  // Populate deep-linked shows before painting, so an empty new record never flashes first.
  React.useLayoutEffect(() => {
    if (!canAccess || activeTab !== routeTab || activeTab !== 'events' || !requestedEdit || events.length === 0) return;

    const target = events.find(event => event.slug === requestedEdit || String(event.id) === requestedEdit);
    if (!target) return;

    const editKey = `${target.id}:${target.slug || ''}`;
    if (autoEditKeyRef.current === editKey) return;

    autoEditKeyRef.current = editKey;
    handleEdit(target);
    setSearchQuery(target.title || target.slug || '');
  }, [canAccess, activeTab, routeTab, requestedEdit, events]);

  const labelOptions = useMemo(() => accounts
    .filter(account => account.account_type === 'label')
    .sort((a, b) => (a.display_name || '').localeCompare(b.display_name || '', 'zh-Hans-CN')), [accounts]);

  if (!token) {
    return <Navigate to={`/login?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`} replace />;
  }

  if (!currentUser) return <SessionStatus />;

  if (!canAccess) {
    return <Navigate to={isLabelEditor && !labelWorkspace ? `/label-workspace${location.search}` : '/'} replace />;
  }

  const consoleTitle = t(labelWorkspace ? 'labelWorkspace' : 'adminConsole');
  const activeNavItem = adminNavGroups.flatMap(group => [...group.items]).find(item => item.tab === activeTab);
  const currentList = activeTab === 'bands' ? bands : activeTab === 'venues' ? venues : activeTab === 'events' ? events : activeTab === 'rehearsal_rooms' ? rehearsalRooms : activeTab === 'accounts' ? accounts : activeTab === 'spots' ? spots : [];

  const query = searchQuery.trim().toLowerCase();
  const filteredList = !query ? currentList : currentList.filter(item => {
    if (activeTab === 'bands') return [item.name, item.name_zh, item.province_zh, item.city_zh, item.genre]
      .some(value => String(value ?? '').toLowerCase().includes(query));
    if (activeTab === 'events') {
      return [item.title, item.slug, item.location, item.date_str].some(value => String(value ?? '').toLowerCase().includes(query));
    } else if (activeTab === 'accounts') {
      return item.username?.toLowerCase().includes(query) ||
        item.display_name?.toLowerCase().includes(query) ||
        item.contact_name?.toLowerCase().includes(query) ||
        item.contact_info?.toLowerCase().includes(query) ||
        item.linked_entity_id?.toLowerCase().includes(query) ||
        t(item.account_type === 'label' ? 'labelAccount' : 'artistAccount').toLowerCase().includes(query) ||
        t(item.status || '').toLowerCase().includes(query);
    } else {
      return item.name?.toLowerCase().includes(query) || 
             item.name_zh?.toLowerCase().includes(query) || 
             item.province_zh?.toLowerCase().includes(query) || 
             item.city_zh?.toLowerCase().includes(query);
    }
  });

  const filteredAssets = activeTab !== 'assets' ? [] : imageAssets.filter(asset => {
    if (assetFilter === 'unused' && asset.used) return false;
    if (!query) return true;
    return asset.path.toLowerCase().includes(query) ||
      asset.url.toLowerCase().includes(query) ||
      asset.references.some(ref => ref.title.toLowerCase().includes(query) || ref.type.toLowerCase().includes(query));
  });

  const visibleLabelOptions = isLabelEditor && currentUser?.accountId
    ? labelOptions.filter(account => Number(account.id) === Number(currentUser.accountId))
    : labelOptions;
  const mainLineupBandIds = formData.lineup[lineupDay]?.bandIds ?? emptyBandIds;
  const setMainLineupBandIds = (bandIds: string[]) => {
    setFormData({
      ...formData,
      lineup: (formData.stops.length ? formData.stops : [createEmptyStop(0,'single')]).map((s,i)=>({
        day:s.label, bandIds:i===lineupDay?bandIds:formData.lineup[i]?.bandIds||[]
      }))
    });
  };
  const getLabelName = (labelAccountId: any) => {
    if (!labelAccountId) return '';
    const label = labelOptions.find(account => String(account.id) === String(labelAccountId));
    return label?.display_name || '';
  };
  const entityName = (tab: AdminTab = activeTab) => {
    const keys: Record<AdminTab, string> = {
      shop: 'shopItems', 'shop-orders': 'shopOrders', 'shop-caps': 'shopCaps', 'shop-stats': 'shopStats',
      bands: 'band',
      venues: 'venueEntity',
      events: 'eventEntity',
      rehearsal_rooms: 'rehearsalRoom',
      spots: 'spot',
      releases: 'release',
      posts: 'contentFeed',
      review: 'map review',
      community: 'moderation',
      players: 'album player',
      accounts: 'account',
      'app-users': 'appUsers',traffic:'traffic',sms:'sms',safety:'safety',sessions:'sessions',
      assets: 'imageAssets',
      settings: 'settings'
    };
    return t(keys[tab]);
  };
  const isAccountTab = activeTab === 'accounts';
  const isRecordTab = activeTab === 'bands' || activeTab === 'venues' || activeTab === 'rehearsal_rooms' || activeTab === 'spots' || activeTab === 'events';
  const Editor = isAccountTab ? 'dialog' : 'div';
  const recordName = activeTab === 'events' ? formData.title : formData.name_zh || formData.name;
  const newRecordLabel = adminLanguage === 'zh' ? `新增${entityName()}` : `New ${entityName()}`;
  const recordListLabel = isAccountTab
    ? t('manageAccounts')
    : adminLanguage === 'zh' ? `${entityName()}列表` : `${entityName()} list`;
  const editorTitle = isEditing ? (isAccountTab ? formData.display_name : recordName) || `${t('edit')} ${entityName()}` : newRecordLabel;
  const assetPicker = (
    <ImageAssetPicker
      isOpen={!!imageAssetPicker}
      token={token || ''}
      onClose={() => setImageAssetPicker(null)}
      onSelect={url => imageAssetPicker?.onSelect(url)}
    />
  );
  const eventStops = formData.stops.length ? formData.stops : [createEmptyStop(0, 'single')];
  const setEventMode = (mode: EventMode) => {
    if (mode === 'single' && formData.stops.length > 1 && !window.confirm(adminLanguage === 'zh'
      ? '改为单场只保留第一站。确定移除其他场次吗？'
      : 'Switching to a single show keeps only the first stop. Remove the other stops?')) return;
    setEventModeState(mode); setLineupDay(0);
    if (mode === 'single') {
      const firstStop = formData.stops[0] || createEmptyStop(0, 'single');
      setFormData({
        ...formData,
        lineup: formData.lineup.slice(0,1),
        stops: [{ ...firstStop, label: firstStop.label.match(/^第 \d+ 站$/) ? '' : firstStop.label }]
      });
      return;
    }

    const stops = formData.stops.length ? formData.stops : [createEmptyStop(0, 'tour')];
    setFormData({
      ...formData,
      stops: stops.map((stop, index) => ({
        ...stop,
        label: stop.label || `第 ${index + 1} 站`
      }))
    });
  };

  return (
    <div className="min-h-[100dvh] min-[960px]:fixed min-[960px]:inset-0 min-[960px]:min-h-0 min-[960px]:overflow-hidden bg-[#0a0502] text-white px-5 pb-5 pt-[calc(4.4rem+env(safe-area-inset-top))] sm:px-6 md:px-10 md:pb-8 md:pt-24 lg:px-12 xl:px-14 font-sans">
      <div className="mx-auto max-w-[1440px] min-[960px]:flex min-[960px]:h-full min-[960px]:flex-col">
        <div className="flex flex-wrap justify-between items-center gap-3 mb-5 shrink-0">
          <h1 className="text-3xl font-serif">{consoleTitle}</h1>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {message && !isRecordTab && !accountEditorOpen && (
              <div className={`px-4 py-2 rounded-lg text-sm font-medium ${message.type === 'success' ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'}`}>
                {message.text}
              </div>
            )}
            <button
              type="button"
              onClick={() => setAdminLanguage(adminLanguage === 'zh' ? 'en' : 'zh')}
              className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-gray-300 hover:bg-white/10 hover:text-white transition-colors"
              title="Switch language"
            >
              <Languages size={17} />
              {adminLanguage === 'zh' ? '中文' : 'EN'}
            </button>
          </div>
        </div>

        <div className="grid items-start gap-5 min-[960px]:min-h-0 min-[960px]:flex-1 min-[960px]:grid-rows-[minmax(0,1fr)] min-[960px]:grid-cols-[11rem_minmax(0,1fr)] min-[960px]:gap-6 xl:grid-cols-[12rem_minmax(0,1fr)]">
          <aside className="rounded-2xl border border-white/10 bg-[#181513] min-[960px]:max-h-full min-[960px]:overscroll-contain min-[960px]:overflow-y-auto">
            <button
              type="button"
              aria-expanded={isAdminNavOpen}
              aria-controls="admin-section-nav"
              onClick={() => setIsAdminNavOpen(open => !open)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium text-white min-[960px]:hidden"
            >
              {activeNavItem ? t(activeNavItem.label) : consoleTitle}
              <ChevronDown size={18} className={isAdminNavOpen ? 'rotate-180 text-orange-300' : 'text-white/55'} />
            </button>
            <nav id="admin-section-nav" aria-label={consoleTitle} className={`${isAdminNavOpen ? 'block border-t border-white/10' : 'hidden'} p-2.5 min-[960px]:block min-[960px]:border-t-0`}>
              {adminNavGroups.map(group => {
                const items = group.items.filter(item => editableTabs.includes(item.tab));
                if (items.length === 0) return null;

                return (
                  <div key={group.label} className="space-y-1 py-2 first:pt-0 last:pb-0 [&+div]:border-t [&+div]:border-white/[0.07]">
                    <h2 className="px-2.5 pb-1 pt-1 text-xs font-semibold text-white/50">{t(group.label)}</h2>
                    {items.map(({ tab, label, icon: Icon }) => {
                      const active = tab === activeTab;
                      return (
                        <Link
                          key={tab}
                          to={{ pathname: location.pathname, search: tab === 'bands' ? '' : `?tab=${tab}` }}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => setIsAdminNavOpen(false)}
                          className={`flex min-h-10 items-center gap-2.5 rounded-lg border px-2.5 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-orange-400 ${active ? 'border-orange-500/30 bg-orange-500/15 text-orange-200' : 'border-transparent text-white/72 hover:bg-white/[0.07] hover:text-white'}`}
                        >
                          <Icon size={17} className="shrink-0" aria-hidden="true" />
                          {t(label)}
                        </Link>
                      );
                    })}
                  </div>
                );
              })}
            </nav>
          </aside>

          <section key={activeTab} className="@container relative min-h-0 min-w-0 min-[960px]:h-full min-[960px]:overflow-y-auto min-[960px]:overscroll-contain min-[960px]:[scrollbar-width:thin]" aria-label={activeNavItem ? t(activeNavItem.label) : consoleTitle}>
        {isAdmin && isShopTab(activeTab) ? (
          <AdminShop token={token || ''} tab={activeTab} />
        ) : activeTab === 'community' && isAdmin ? (
          <CommunityReviewPanel token={token || ''} />
        ) : activeTab === 'review' && isAdmin ? (
          <MapSubmissionReviewPanel />
         ) : activeTab==='safety'&&isAdmin ? <SafetyPanel token={token||''}/> : activeTab==='sessions'&&isAdmin ? <AdminSessions token={token||''}/> : (activeTab==='traffic'||activeTab==='sms')&&isAdmin ? (
          <AdminMetrics key={activeTab} token={token||''} sms={activeTab==='sms'}/>
        ) : activeTab === 'app-users' && isAdmin ? (
          <AdminAppUsers token={token} language={adminLanguage} />
        ) : activeTab === 'releases' && isAdmin ? (
          <MusicCatalogAdmin />
        ) : activeTab === 'posts' ? (
          <ContentAdminPanel />
        ) : activeTab === 'players' ? (
          <AlbumPlayersAdminPanel token={token || ''} />
        ) : activeTab === 'settings' ? (
          <div className="bg-[#1a1a1a] p-6 rounded-2xl border border-white/10 max-w-md">
            <h2 className="text-xl mb-6 font-medium flex items-center gap-2">
              <KeyRound size={20} className="text-[#ff4e00]" />
              {t('changePassword')}
            </h2>
            <form onSubmit={handleChangePassword} aria-busy={changingPassword}>
              <fieldset disabled={changingPassword} className="space-y-4">
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder={t('currentPassword')}
                  value={passwordForm.oldPassword}
                  onChange={e => setPasswordForm({...passwordForm, oldPassword: e.target.value})}
                  className="bg-black/50 border border-white/10 rounded px-3 py-2 text-sm w-full text-white focus:outline-none focus:border-[#ff4e00]"
                />
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  placeholder={t('newPassword')}
                  value={passwordForm.newPassword}
                  onChange={e => setPasswordForm({...passwordForm, newPassword: e.target.value})}
                  className="bg-black/50 border border-white/10 rounded px-3 py-2 text-sm w-full text-white focus:outline-none focus:border-[#ff4e00]"
                />
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  placeholder={t('confirmNewPassword')}
                  value={passwordForm.confirmPassword}
                  onChange={e => setPasswordForm({...passwordForm, confirmPassword: e.target.value})}
                  className="bg-black/50 border border-white/10 rounded px-3 py-2 text-sm w-full text-white focus:outline-none focus:border-[#ff4e00]"
                />
                <button type="submit" className="w-full bg-[#ff4e00] text-white rounded py-2 text-sm font-medium hover:bg-[#ff4e00]/90">
                  {changingPassword ? t('savingRecord') : t('updatePassword')}
                </button>
              </fieldset>
            </form>
          </div>
        ) : activeTab === 'assets' ? (
          <div className="space-y-6">
            {studioMedia.value && <p className="text-sm text-stone-400">文章私有图片 · 保留待核对 {studioMedia.value.protectedDrafts} 张 · 注销满 30 天可回收 {studioMedia.value.reclaimable} 张（{(studioMedia.value.bytes/1048576).toFixed(1)} MB）</p>}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="bg-[#1a1a1a] p-5 rounded-2xl border border-white/10">
                <div className="flex items-center gap-2 text-gray-400 text-xs uppercase tracking-wide mb-2">
                  <ImageIcon size={15} /> Total Images
                </div>
                <div className="text-2xl font-semibold">{imageAssetSummary.totalCount}</div>
              </div>
              <div className="bg-[#1a1a1a] p-5 rounded-2xl border border-white/10">
                <div className="flex items-center gap-2 text-gray-400 text-xs uppercase tracking-wide mb-2">
                  <HardDrive size={15} /> Total Size
                </div>
                <div className="text-2xl font-semibold">{formatBytes(imageAssetSummary.totalSize)}</div>
              </div>
              <div className="bg-[#1a1a1a] p-5 rounded-2xl border border-white/10">
                <div className="flex items-center gap-2 text-gray-400 text-xs uppercase tracking-wide mb-2">
                  <LinkIcon size={15} /> Used
                </div>
                <div className="text-2xl font-semibold text-green-400">{imageAssetSummary.usedCount}</div>
              </div>
              <div className="bg-[#1a1a1a] p-5 rounded-2xl border border-white/10">
                <div className="flex items-center gap-2 text-gray-400 text-xs uppercase tracking-wide mb-2">
                  <Trash2 size={15} /> Unused
                </div>
                <div className="text-2xl font-semibold text-yellow-400">{imageAssetSummary.unusedCount}</div>
                <div className="text-xs text-gray-500 mt-1">{formatBytes(imageAssetSummary.unusedSize)}</div>
              </div>
            </div>

            <div className="bg-[#1a1a1a] p-5 md:p-6 rounded-2xl border border-white/10">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
                <div>
                  <h2 className="text-xl font-medium flex items-center gap-2">
                    <ImageIcon size={20} className="text-[#ff4e00]" />
                    Image Assets / 图片资源
                  </h2>
                  <p className="text-sm text-gray-500 mt-1">Sorted by file size. Only local /uploads images are audited.</p>
                </div>
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="flex gap-2 bg-black/50 rounded-lg p-1 border border-white/10">
                    <button
                      type="button"
                      onClick={() => setAssetFilter('all')}
                      className={`px-3 py-1.5 text-xs rounded-md transition-colors ${assetFilter === 'all' ? 'bg-[#ff4e00] text-white' : 'text-gray-400 hover:text-white'}`}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => setAssetFilter('unused')}
                      className={`px-3 py-1.5 text-xs rounded-md transition-colors ${assetFilter === 'unused' ? 'bg-[#ff4e00] text-white' : 'text-gray-400 hover:text-white'}`}
                    >
                      Unused
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={fetchData}
                    className="px-4 py-2 text-sm rounded-lg bg-white/10 text-white hover:bg-white/15 transition-colors"
                  >
                    Refresh
                  </button>
                </div>
              </div>

              <div className="relative mb-5">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" size={16} />
                <input
                  type="text"
                  placeholder="Search path or reference..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="bg-black/50 border border-white/10 rounded-lg pl-9 pr-4 py-2 text-sm text-white focus:outline-none focus:border-[#ff4e00] w-full"
                />
              </div>

              {loading ? (
                <div className="text-center py-12 text-gray-500">Loading image assets...</div>
              ) : filteredAssets.length === 0 ? (
                <div className="text-center py-12 text-gray-500">No image assets found.</div>
              ) : (
                <ProgressiveRows key={assetFilter + ':' + query} items={filteredAssets} english={adminLanguage === 'en'}>{(rows, more) => (
                <div className="space-y-3">
                  {rows.map(asset => (
                    <div key={asset.url} className={`grid grid-cols-1 lg:grid-cols-[96px_minmax(0,1fr)_220px] gap-4 rounded-lg border p-4 bg-black/30 ${asset.used ? 'border-white/5' : 'border-yellow-500/30'}`}>
                      <button type="button" onClick={() => viewArtwork(asset.url, 0, asset.filename)} className="block h-24 w-24 overflow-hidden rounded-lg border border-white/10 bg-black/50">
                        <img loading="lazy" decoding="async" src={asset.url} alt={asset.filename} className="h-full w-full object-cover" />
                      </button>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-2">
                          <span className="font-medium text-white wrap-anywhere">{asset.filename}</span>
                          <span className={`text-[10px] px-2 py-0.5 rounded-full ${asset.used ? 'bg-green-500/10 text-green-400' : 'bg-yellow-500/10 text-yellow-400'}`}>
                            {asset.used ? 'Used' : 'Unused'}
                          </span>
                        </div>
                        <div className="text-xs text-gray-500 font-mono break-all">{asset.url}</div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {asset.references.length > 0 ? asset.references.map((ref, index) => (
                            <span key={`${ref.field}-${index}`} className="wrap-anywhere text-xs bg-white/5 text-gray-300 px-2 py-1 rounded">
                              {ref.type}: {ref.title}
                            </span>
                          )) : (
                            <span className="text-xs bg-yellow-500/10 text-yellow-400 px-2 py-1 rounded">No database reference</span>
                          )}
                        </div>
                      </div>
                      <div className="lg:text-right text-sm">
                        <div className="text-lg font-semibold text-white">{formatBytes(asset.size)}</div>
                        <div className="text-xs text-gray-500 mt-1">{new Date(asset.modifiedAt).toLocaleString()}</div>
                        <div className="text-xs text-gray-600 mt-2 font-mono break-all">{asset.path}</div>
                        {!asset.used && (
                          <div className="mt-4 flex justify-start lg:justify-end">
                            {confirmDeleteAssetUrl === asset.url ? (
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-red-400">Delete?</span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUnusedAsset(asset)}
                                  className="px-2 py-1 text-xs bg-red-500 text-white rounded hover:bg-red-600 transition-colors"
                                >
                                  Yes
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteAssetUrl(null)}
                                  className="px-2 py-1 text-xs bg-white/10 text-white rounded hover:bg-white/20 transition-colors"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteAssetUrl(asset.url)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors"
                              >
                                <Trash2 size={13} /> Delete Unused
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                  {more}
                </div>
                )}</ProgressiveRows>
              )}
            </div>
          </div>
        ) : (
        <div className={isAccountTab ? 'min-w-0' : 'grid items-start gap-4 @[42rem]:grid-cols-[minmax(12rem,27%)_minmax(0,1fr)] @[42rem]:gap-5'}>
          {isAccountTab ? (
            <section className="min-w-0 overflow-hidden rounded-xl border border-white/10 bg-[#181513]" aria-labelledby="admin-accounts-title">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-4">
                <h2 id="admin-accounts-title" className="mr-auto text-lg font-semibold">
                  {recordListLabel} <span className="ml-1 text-xs font-normal tabular-nums text-white/50">{filteredList.length} / {accounts.length}</span>
                </h2>
                <label className="relative min-w-44 flex-1 sm:max-w-64">
                  <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/45" aria-hidden="true" />
                  <input aria-label={t('searchAccounts')} placeholder={adminLanguage === 'zh' ? '搜索账号或联系方式' : t('searchAccounts')} value={searchQuery} onChange={event => setSearchQuery(event.target.value)} className={`${inputClass} pl-9`} />
                </label>
                <button type="button" onClick={() => { resetForm(); setAccountEditorOpen(true); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#ff4e00] px-3 text-sm font-semibold text-white hover:bg-[#ff681f]">
                  <Plus size={16} aria-hidden="true" />{newRecordLabel}
                </button>
              </div>
              <ProgressiveRows key={query} items={loading ? [] : filteredList} english={adminLanguage === 'en'}>{(rows, more) => (
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={recordListLabel}>
                <table className="block w-full border-collapse text-left text-sm @[48rem]:table">
                  <thead className="sr-only bg-black/20 text-xs text-white/65 @[48rem]:not-sr-only">
                    <tr>
                      {[t('account'), t('accountType'), t('status'), t('linkedEntityId'), t('contactInfo'), t('actions')].map(column => (
                        <th key={column} scope="col" className="whitespace-nowrap px-3 py-3 font-semibold first:pl-4">{column}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="block divide-y divide-white/[0.08] @[48rem]:table-row-group">
                    {loading || !filteredList.length ? (
                      <tr><td colSpan={6} className="px-4 py-10 text-center text-white/55">{loading ? t('loading') : t('noRecords')}</td></tr>
                    ) : rows.map(account => (
                      <tr key={account.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-4 align-middle hover:bg-white/[0.035] @[48rem]:table-row @[48rem]:p-0">
                        <th scope="row" className="col-span-2 min-w-0 font-medium @[48rem]:px-3 @[48rem]:py-3 @[48rem]:pl-4">
                          <span className="block wrap-anywhere @[48rem]:max-w-48">{account.display_name}</span>
                          <span className="mt-0.5 block wrap-anywhere font-mono text-xs text-white/50">@{account.username}</span>
                          {account.account_type==='label' && <div className="mt-1 space-y-1 text-xs text-stone-400">
                            <span>成员管理</span>
                            <div className="flex flex-wrap gap-2">{account.members?.length ? account.members.map((m:{name:string,id:number})=><Link key={m.id} to={'/admin?tab=app-users&member='+m.id} className="text-orange-200 hover:underline">{m.name} #{m.id}</Link>) : '暂无管理成员'}</div>
                            {account.pendingMembers?.length > 0 && <div className="mt-1 text-xs text-orange-200">
                              {account.status === 'active' ? <Link to="/admin?tab=app-users&view=claims" className="underline">前往认领审核</Link> : '启用后待复核'} · {account.pendingMembers.map((m:{name:string,id:number})=>m.name+' #'+m.id).join('、')}
                            </div>}
                          </div>}
                        </th>
                        <td className="whitespace-nowrap @[48rem]:px-3 @[48rem]:py-3">{t(account.account_type === 'label' ? 'labelAccount' : 'artistAccount')}</td>
                        <td className="whitespace-nowrap @[48rem]:px-3 @[48rem]:py-3">
                          <span className={`rounded-md px-2 py-1 text-xs ${accountStateStyle[account.status] ?? 'bg-white/10 text-white/70'}`}>{t(account.status) || '—'}</span>
                        </td>
                        <td className="col-span-2 wrap-anywhere text-white/70 @[48rem]:max-w-40 @[48rem]:px-3 @[48rem]:py-3"><span className="mr-2 text-xs text-white/50 @[48rem]:hidden">{t('linkedEntityId')}</span>{account.linked_entity_id || '—'}</td>
                        <td className="col-span-2 wrap-anywhere text-white/70 @[48rem]:max-w-48 @[48rem]:px-3 @[48rem]:py-3">
                          <span className="mr-2 text-xs text-white/50 @[48rem]:hidden">{t('contactInfo')}</span>
                          {account.contact_name && <span className="mr-2 @[48rem]:block">{account.contact_name}</span>}
                          <span>{account.contact_info || (!account.contact_name && '—')}</span>
                        </td>
                        <td className="col-span-2 mt-2 @[48rem]:px-3 @[48rem]:py-3">
                          {confirmDeleteId === account.id ? (
                            <div className="flex items-center gap-2 whitespace-nowrap text-xs">
                              <button type="button" onClick={() => void handleDelete(account.id)} className="rounded-md bg-red-400/10 px-2 py-1.5 text-red-200 hover:bg-red-400/20">{t('confirmDeleteRecord')}</button>
                              <button type="button" onClick={() => setConfirmDeleteId(null)} className="rounded-md px-2 py-1.5 text-white/65 hover:bg-white/10">{t('cancel')}</button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <button type="button" aria-label={`${t('edit')} ${account.display_name}`} onClick={() => {
                                setConfirmDeleteId(null);
                                setMessage(null);
                                handleEdit(account);
                                setAccountEditorOpen(true);
                              }} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-white/10 px-2.5 py-1.5 text-xs text-white/85 hover:border-orange-400/40 hover:text-orange-200">
                                <Edit2 size={13} aria-hidden="true" />{t('edit')}
                              </button>
                              <button type="button" aria-label={`${t('delete')} ${account.display_name}`} onClick={() => setConfirmDeleteId(account.id)} className="grid size-8 place-items-center rounded-md text-white/50 hover:bg-red-400/10 hover:text-red-300"><Trash2 size={15} aria-hidden="true" /></button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {more}
              </div>
              )}</ProgressiveRows>
            </section>
          ) : (
            <aside className="order-1 overflow-hidden rounded-xl border border-white/10 bg-[#181513] @[42rem]:sticky @[42rem]:top-20 min-[960px]:@[42rem]:top-0 @[42rem]:col-start-1 @[42rem]:row-start-1" aria-label={recordListLabel}>
              <div className="space-y-3 border-b border-white/10 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">{recordListLabel} <span className="ml-1 whitespace-nowrap text-xs font-normal tabular-nums text-white/50">{filteredList.length}/{currentList.length}</span></h2>
                  <button type="button" disabled={savingForm || uploadingImage} onClick={() => {
                    resetForm();
                    recordFormRef.current?.scrollIntoView({ block: 'start' });
                  }} className="inline-flex min-h-8 items-center gap-1 rounded-md border border-orange-400/25 bg-orange-400/10 px-2 text-xs font-medium text-orange-200 hover:bg-orange-400/20 disabled:opacity-40">
                    <Plus size={14} aria-hidden="true" />{t('addNew')}
                  </button>
                </div>
                <label className="relative block">
                  <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/45" />
                  <input aria-label={t('search')} placeholder={t('search')} value={searchQuery} onChange={event => setSearchQuery(event.target.value)} className={`${inputClass} pl-9`} />
                </label>
              </div>
              {loading ? <p role="status" className="p-4 text-sm text-white/55">{t('loading')}</p>
                : !filteredList.length ? <p className="p-4 text-sm text-white/55">{t('noRecords')}</p>
                : <ProgressiveRows key={activeTab + ':' + query} items={filteredList} english={adminLanguage === 'en'}>{(rows, more) => (
                  <ul className="max-h-[15rem] divide-y divide-white/[0.07] overflow-y-auto @[42rem]:max-h-[calc(100dvh-16rem)]">
                  {rows.map(item => {
                    const selected = isEditing && currentId === item.id;
                    const title = activeTab === 'events' ? item.title : item.name_zh || item.name;
                    const details = activeTab === 'events'
                      ? [item.date_str, item.location, getLabelName(item.label_account_id)]
                      : [item.city_zh || item.province_zh, item.genre || item.price_info || item.type || (item.capacity ? `${t('capacity')} ${item.capacity}` : '')];
                    return (
                      <li key={item.id} className={`flex items-center gap-1 border-l-2 px-2 ${selected ? 'border-orange-400 bg-orange-400/10' : 'border-transparent hover:bg-white/[0.035]'}`}>
                        {confirmDeleteId === item.id ? (
                          <div className="flex min-h-14 flex-1 flex-wrap items-center gap-2 px-2 py-1.5 text-xs">
                            <span className="mr-auto break-words text-orange-200">{t('delete')}「{title}」？</span>
                            <button type="button" onClick={() => void handleDelete(item.id)} className="rounded px-1.5 py-1 text-red-300 hover:bg-red-400/15">{t('delete')}</button>
                            <button type="button" onClick={() => setConfirmDeleteId(null)} className="rounded px-1.5 py-1 text-white/65 hover:bg-white/10">{t('cancel')}</button>
                          </div>
                        ) : (
                          <>
                            <button type="button" disabled={savingForm || uploadingImage} aria-label={`${t('edit')} ${title}`} aria-pressed={selected}
                              className="min-w-0 flex-1 px-2 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-orange-400 disabled:opacity-45"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                setMessage(null);
                                handleEdit(item);
                                recordFormRef.current?.scrollIntoView({ block: 'start' });
                              }}>
                              <span className="block wrap-anywhere text-sm font-semibold">{title}</span>
                              <span className="mt-0.5 block wrap-anywhere text-xs text-white/55">{details.filter(Boolean).join(' · ')}</span>
                              {isFeaturedEvent(item.is_active) && <span className="mt-0.5 block text-xs text-orange-300">{t('featuredRecord')}</span>}
                            </button>
                            <button type="button" disabled={savingForm || uploadingImage} aria-label={`${t('delete')} ${title}`} onClick={() => setConfirmDeleteId(item.id)}
                              className="grid size-8 shrink-0 place-items-center rounded-md text-white/45 hover:bg-red-400/10 hover:text-red-300 disabled:opacity-35">
                              <Trash2 size={14} aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </li>
                    );
                  })}
                    {more && <li>{more}</li>}
                </ul>
                  )}</ProgressiveRows>}
            </aside>
          )}
          <Editor
            ref={element => {
              if (element instanceof HTMLDialogElement) accountDialogRef.current = element;
              else recordFormRef.current = element;
            }}
            hidden={activeTab === 'events' && !!requestedEdit && loading && !events.length}
            aria-labelledby="admin-record-editor-title"
            onCancel={event => {
              event.preventDefault();
              if (imageAssetPicker) setImageAssetPicker(null);
              else if (!savingForm && !uploadingImage) setAccountEditorOpen(false);
            }}
            className={isAccountTab
              ? '@container/editor m-auto max-h-[calc(100dvh-2rem)] w-[min(42rem,calc(100%_-_2rem))] max-w-none overflow-y-auto rounded-2xl border border-white/12 bg-[#181513] p-0 text-white shadow-2xl backdrop:bg-black/70'
              : '@container/editor order-2 min-w-0 scroll-mt-24 space-y-4 @[42rem]:col-start-2 @[42rem]:row-start-1'}
          >
            <div className={`flex flex-wrap items-center justify-between gap-2 border-white/10 bg-[#181513] px-4 py-3 sm:px-5 ${isAccountTab ? 'sticky top-0 z-10 border-b' : 'rounded-xl border'}`}>
              <h2 id="admin-record-editor-title" className="flex min-w-0 items-center gap-2 text-xl font-medium">
                {isEditing ? <Edit2 size={20} className="shrink-0 text-[#ff4e00]" /> : <Plus size={20} className="shrink-0 text-[#ff4e00]" />}
                <span className="min-w-0 wrap-anywhere">{editorTitle}</span>
              </h2>
              {isAccountTab && <button type="button" aria-label={t('cancel')} disabled={savingForm || uploadingImage} onClick={() => setAccountEditorOpen(false)} className="rounded-md p-2 text-white/60 hover:bg-white/10 hover:text-white"><X size={18} /></button>}
              {!isEditing && activeTab !== 'accounts' && (
                <button 
                  onClick={openImport} disabled={loadingImport}
                  className="flex items-center gap-1.5 text-xs bg-white/10 hover:bg-white/20 text-white px-3 py-1.5 rounded-lg transition-colors"
                >
                  <Upload size={14} /> {loadingImport ? t('loading') : t('bulkImport')}
                </button>
              )}
            </div>
            <form inert={savingForm} aria-busy={savingForm || uploadingImage} onSubmit={handleSubmit} className={`space-y-5 ${isAccountTab ? 'px-4 pt-4 sm:px-5' : ''}`}>
              {activeTab === 'bands' ? <>
                <RecordEditSection id="band-basics" title="基础资料">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="地图显示名"><input required placeholder="乐队在地图上的名称" value={formData.name_zh} onChange={event => setFormData({ ...formData, name_zh: event.target.value })} className={inputClass} /></Field>
                    <Field label="英文名或别名（选填）"><input placeholder="留空时沿用地图显示名" value={formData.name} onChange={event => setFormData({ ...formData, name: event.target.value })} className={inputClass} /></Field>
                    <Field label={t('province')}>
                      <select required value={formData.province_id} onChange={handleProvinceChange} className={inputClass}>
                        <option value="" disabled>{t('selectProvince')}</option>
                        {provinces.map(province => <option key={province.en} value={province.en}>{province.zh}</option>)}
                      </select>
                    </Field>
                    <Field label={t('city')}>
                      <select required value={formData.city_id} onChange={handleCityChange} disabled={!formData.province_id} className={`${inputClass} disabled:opacity-50`}>
                        <option value="" disabled>{formData.province_id ? t('selectCity') : '请先选择省份'}</option>
                        {cities.map(city => <option key={city.en} value={city.en}>{city.zh}</option>)}
                      </select>
                    </Field>
                    <GenrePicker title={t('genre')} value={formData.genre} bandId={currentId} onChange={genre => setFormData({ ...formData, genre })} />
                    {isAdmin && <Field label={t('label')}>
                      <select value={formData.label_account_id} onChange={event => setFormData({ ...formData, label_account_id: event.target.value })} className={inputClass}>
                        <option value="">不绑定厂牌</option>
                        {visibleLabelOptions.map(label => <option key={label.id} value={label.id}>{label.display_name}</option>)}
                      </select>
                    </Field>}
                  </div>
                  <Field label="内部编号">
                    <input required readOnly={isEditing} placeholder="例如 carsick-cars" value={formData.band_id}
                      onChange={event => setFormData({ ...formData, band_id: event.target.value })} className={`${inputClass} font-mono`} />
                    <span className="text-xs text-white/50">{isEditing ? '编号用于关联地图和历史演出，保存后固定。' : '建议使用英文小写和连字符。'}</span>
                  </Field>
                </RecordEditSection>

                <RecordEditSection id="band-profile" title="介绍与封面">
                  <Field label="乐队介绍"><textarea required placeholder="介绍乐队的风格、成员或创作背景" value={formData.intro}
                    onChange={event => setFormData({ ...formData, intro: event.target.value })} className={`${inputClass} min-h-28 resize-y`} /></Field>
                  <div className="space-y-2">
                    <p className={labelClass}>封面图片（选填）</p>
                    <div className="flex flex-wrap items-start gap-3 rounded-lg border border-white/10 bg-black/20 p-3 sm:flex-nowrap">
                      {formData.image_url
                        ? <img src={formData.image_url} alt="乐队封面预览" className="h-24 w-24 shrink-0 rounded-lg bg-black/40 object-cover" />
                        : <div className="grid h-24 w-24 shrink-0 place-items-center rounded-lg border border-dashed border-white/15 text-white/45"><ImageIcon size={22} aria-hidden /></div>}
                      <div className="min-w-[11rem] flex-1 space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          <label className="relative inline-flex min-h-8 cursor-pointer items-center gap-1.5 overflow-hidden rounded-md border border-orange-400/25 bg-orange-400/10 px-2.5 text-xs text-orange-200 focus-within:outline-2 focus-within:outline-orange-400">
                            <Upload size={13} aria-hidden />{uploadingImage ? '正在压缩上传…' : '上传图片'}
                            <input className="absolute inset-0 h-full w-full cursor-pointer opacity-0" type="file" accept="image/*"
                              disabled={uploadingImage || savingForm} onChange={handleImageUpload} />
                          </label>
                          <button type="button" disabled={uploadingImage || savingForm} onClick={() => openImageAssetPicker(url => setFormData(prev => ({ ...prev, image_url: url })))} className="rounded-md border border-white/10 px-2.5 py-1.5 text-xs text-white/70 hover:bg-white/5">从素材库选择</button>
                          <button type="button" aria-pressed={imageInputType === 'url'} onClick={() => setImageInputType(value => value === 'url' ? 'upload' : 'url')}
                            className="rounded-md border border-white/10 px-2.5 py-1.5 text-xs text-white/70 hover:bg-white/5 aria-pressed:bg-white/10">用网址</button>
                        </div>
                        {imageInputType === 'url' && <input aria-label="封面图片网址" inputMode="url" placeholder="https://…" disabled={uploadingImage} value={formData.image_url}
                          onChange={event => setFormData({ ...formData, image_url: event.target.value })} className={compactInputClass} />}
                        <p className="text-xs leading-5 text-white/55">上传的图片会自动压缩至 300 KB 以内。</p>
                        {formData.image_url && <button type="button" onClick={() => setFormData(prev => ({ ...prev, image_url: '' }))}
                          className="text-xs text-white/60 underline hover:text-orange-200">移除此封面</button>}
                      </div>
                    </div>
                  </div>
                </RecordEditSection>

                <RecordEditSection key={currentId ?? 'new'} id="band-links" title="乐队主页与链接">
                  {isAdmin ? bandHubReady ? <>
                    <MusicLinksEditor links={bandHub.links} onChange={links => setBandHub({ ...bandHub, links, linksEdited: true })} isBand />
                    <div className="space-y-2 border-t border-white/10 pt-3">
                      <Field label="主页地址">
                        <div className="flex h-10 overflow-hidden rounded-lg border border-white/12 bg-black/35 focus-within:border-orange-400/70">
                          <span aria-hidden className="flex shrink-0 items-center border-r border-white/10 bg-white/[0.035] px-2.5 font-mono text-xs text-white/55">/bands/</span>
                          <input aria-label="乐队主页地址" className="min-w-0 grow bg-transparent px-2.5 text-sm text-white outline-none placeholder:text-white/35"
                            maxLength={100} value={bandHub.slug} readOnly={Boolean(bandHub.savedSlug)}
                            placeholder={currentId === null ? "留空使用默认地址" : String(currentId)}
                            onChange={event => setBandHub({ ...bandHub, slug: event.target.value })} />
                        </div>
                        {bandHub.savedSlug
                          ? <span className="text-xs text-white/55">已保存的自定义地址固定。</span>
                          : <span className="text-xs text-white/55">选填。自定义地址保存后固定。</span>}
                      </Field>
                      {currentId !== null && <a href={`/bands/${currentId}`} target="_blank" rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-orange-200 hover:underline">
                        查看主页 <ArrowUpRight size={14} aria-hidden />
                      </a>}
                    </div>
                  </> : bandHubError ? <div role="alert" className="space-y-2 text-sm text-orange-300">
                    <p>无法读取乐队主页链接：{bandHubError}</p>
                    <button type="button" className="underline" onClick={() => setBandHubRetry(value => value + 1)}>重新加载</button>
                  </div> : <p role="status" className="text-sm text-white/65">正在加载乐队主页链接…</p> : <>
                    <MusicLinksEditor isBand legacyOnly links={bandHub.links}
                      onChange={links => setBandHub({ ...bandHub, links, linksEdited: true })} />
                    {currentId !== null && <Link to={`/corrections?kind=band&id=${currentId}`} target="_blank" className="text-xs text-orange-200 hover:underline">
                      其他平台请提交勘误 ↗
                    </Link>}
                  </>}
                </RecordEditSection>
                <RecordEditSection id="band-contact" title="公开联系方式">
                  <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
                    <Field label="方式">
                      <select value={contactType} onChange={event => {
                        setContactType(event.target.value as typeof contactType);
                        setContactValue('');
                      }} className={inputClass}>
                        <option value="">不公开</option>
                        {Object.entries(contactMethods).map(([key, method]) => <option key={key} value={key}>{method.label}</option>)}
                      </select>
                    </Field>
                    {contactType && <Field label={contactMethods[contactType].label}>
                      <input type={contactType === 'email' ? 'email' : contactType === 'phone' ? 'tel' : 'text'} required
                        placeholder={contactMethods[contactType].placeholder} value={contactValue} onChange={event => setContactValue(event.target.value)} className={inputClass} />
                    </Field>}
                  </div>
                  <p className="text-xs text-white/55">填写的联系方式会在地图乐队详情中显示。</p>
                </RecordEditSection>
              </> : <>
              <RecordEditSection id="record-basics" title={isAccountTab ? undefined : t('recordBasics')}>
              {activeTab !== 'events' && !isAccountTab && (
                <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-2 gap-4">
                  <Field label={t('name')}>
                    <input required placeholder={t('subtitleName')} value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} className={inputClass} />
                  </Field>
                  <Field label={t('chineseName')}>
                    <input required placeholder={t('primaryChineseName')} value={formData.name_zh} onChange={e => setFormData({...formData, name_zh: e.target.value})} className={inputClass} />
                  </Field>
                </div>
              )}
              {activeTab !== 'events' && activeTab !== 'accounts' && (
                <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-2 gap-4">
                  <Field label={t('province')}>
                    <select required value={formData.province_id} onChange={handleProvinceChange} className={inputClass}>
                      <option value="" disabled>{t('selectProvince')}</option>
                      {provinces.map(p => (
                        <option key={p.en} value={p.en}>{p.zh} ({p.en})</option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t('city')}>
                    <select required value={formData.city_id} onChange={handleCityChange} disabled={!formData.province_id} className={`${inputClass} disabled:opacity-50`}>
                      <option value="" disabled>{t('selectCity')}</option>
                      {cities.map(c => (
                        <option key={c.en} value={c.en}>{c.zh} ({c.en})</option>
                      ))}
                    </select>
                  </Field>
                </div>
              )}

              {activeTab === 'venues' ? (
                <Field label={t('venueId')}><input required readOnly={isEditing} title="编号用于关联历史演出，保存后固定。" placeholder="e.g. school-bar" value={formData.venue_id} onChange={e => setFormData({...formData, venue_id: e.target.value})} className={inputClass} /></Field>
              ) : activeTab === 'rehearsal_rooms' ? (
                <Field label={t('roomId')}><input required placeholder="e.g. super-rehearsal" value={formData.room_id} onChange={e => setFormData({...formData, room_id: e.target.value})} className={inputClass} /></Field>
              ) : activeTab === 'spots' ? (
                <Field label={t('spotId')}><input required placeholder="e.g. fruityspace" value={formData.spot_id} onChange={e => setFormData({...formData, spot_id: e.target.value})} className={inputClass} /></Field>
              ) : null}

              {activeTab === 'events' ? (
                <>
                  <Field label={t('slug')}>
                    <input required placeholder="e.g. tingkaozai-night-decides-acoustic-live" disabled={uploadingImage} value={formData.slug} onChange={e => setFormData({...formData, slug: e.target.value})} className={inputClass} />
                  </Field>
                  <Field label={t('eventTitle')}>
                    <input required placeholder={t('eventTitle')} value={formData.title} onChange={e => setFormData({...formData, title: e.target.value})} className={inputClass} />
                  </Field>
                  <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-2 gap-4">
                    {isAdmin ? (
                      <Field label={t('label')}>
                        <select
                          value={formData.label_account_id}
                          onChange={e => {
                            const selectedLabel = visibleLabelOptions.find(label => String(label.id) === e.target.value);
                            setFormData({
                              ...formData,
                              label_account_id: e.target.value,
                              organizer: selectedLabel?.display_name || ''
                            });
                          }}
                          className={inputClass}
                        >
                          <option value="">不绑定厂牌</option>
                          {visibleLabelOptions.map(label => (
                            <option key={label.id} value={label.id}>{label.display_name}</option>
                          ))}
                        </select>
                      </Field>
                    ) : (
                      <div className="rounded-lg border border-white/10 bg-black/35 px-3 py-2 text-sm text-white/72">
                        厂牌：{currentUser?.displayName}
                      </div>
                    )}
                    <Field label={t('status')}>
                      <select value={formData.status} onChange={e => setFormData({...formData, status: e.target.value})} className={inputClass}>
                        <option value="on_sale">售票中</option>
                        <option value="upcoming">即将开始</option>
                        <option value="sold_out">已售罄</option>
                        <option value="ended">已结束</option>
                        <option value="cancelled">已取消</option>
                        <option value="postponed">已延期</option>
                      </select>
                    </Field>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <span className={labelClass}>{t('eventType')}</span>
                      <div className="flex gap-2 rounded-lg border border-white/10 bg-black/50 p-1">
                        <button
                          type="button"
                          disabled={uploadingImage} onClick={() => setEventMode('single')}
                          className={`rounded-md px-3 py-1.5 text-xs transition-colors ${eventMode === 'single' ? 'bg-[#ff4e00] text-white' : 'text-gray-400 hover:text-white'}`}
                        >
                          {t('singleEvent')}
                        </button>
                        <button
                          type="button"
                          disabled={uploadingImage} onClick={() => setEventMode('tour')}
                          className={`rounded-md px-3 py-1.5 text-xs transition-colors ${eventMode === 'tour' ? 'bg-[#ff4e00] text-white' : 'text-gray-400 hover:text-white'}`}
                        >
                          {t('tourEvent')}
                        </button>
                      </div>
                    </div>
                    <p className="text-xs leading-6 text-gray-500">
                      {eventMode === 'single' ? t('singleHelp') : t('tourHelp')}
                    </p>
                  </div>
                  <Field label={t('legacyTicketUrl')}>
                    <input placeholder={t('optional')} value={formData.ticket_url} onChange={e => setFormData({...formData, ticket_url: e.target.value})} className={inputClass} />
                  </Field>
                  <div className="rounded-xl border border-white/10 bg-black/25 p-3 text-xs text-gray-400 space-y-1">
                    <div><span className="text-gray-500">{t('autoDate')}:</span> {buildEventLegacyFields(formData, venues).date_str || t('autoEmpty')}</div>
                    <div><span className="text-gray-500">{t('autoLocation')}:</span> {buildEventLegacyFields(formData, venues).location || t('autoEmpty')}</div>
                    <div><span className="text-gray-500">{t('autoAddress')}:</span> {buildEventLegacyFields(formData, venues).address || t('autoEmpty')}</div>
                  </div>
                  {isAdmin && (
                    <label className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer">
                      <input type="checkbox" checked={formData.is_active} onChange={e => setFormData({...formData, is_active: e.target.checked})} className="rounded border-white/10 bg-black/50 text-[#ff4e00] focus:ring-[#ff4e00]" />
                      {t('setActive')}
                    </label>
                  )}
                </>
              ) : activeTab === 'accounts' ? (
                <>
                  <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-2 gap-4">
                    <Field label={t('accountType')}>
                      <select
                        required
                        value={formData.account_type}
                        onChange={e => setFormData({...formData, account_type: e.target.value})}
                        className={inputClass}
                      >
                        <option value="artist">艺人账号</option>
                        <option value="label">厂牌账号</option>
                      </select>
                    </Field>
                    <Field label={t('status')}>
                      <select
                        value={formData.status}
                        onChange={e => setFormData({...formData, status: e.target.value})}
                        className={inputClass}
                      >
                        <option value="active">启用</option>
                        <option value="pending">待确认</option>
                        <option value="disabled">停用</option>
                      </select>
                    </Field>
                  </div>
                  <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-2 gap-4">
                    <Field label={t('username')}>
                      <input required placeholder="e.g. maybe-mars" value={formData.username} onChange={e => setFormData({...formData, username: e.target.value})} className={inputClass} />
                    </Field>
                    <p className="self-center text-xs text-stone-400">在「用户与角色」中绑定成员，使用个人账号管理。</p>
                  </div>
                  <Field label={t('displayName')}>
                    <input required placeholder="e.g. Maybe Mars / 兵马司" value={formData.display_name} onChange={e => setFormData({...formData, display_name: e.target.value})} className={inputClass} />
                  </Field>
                  <div className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-4">
                    <div className="flex items-center justify-between">
                      <span className={labelClass}>{t('logo')}</span>
                      {formData.logo_url && (
                        <button type="button" disabled={uploadingImage} onClick={handleRemoveLogo} className="text-xs text-red-400 hover:text-red-300">
                          Remove
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-[auto_1fr] gap-2">
                      <button
                        type="button"
                        onClick={() => openImageAssetPicker(url => setFormData(prev => ({ ...prev, logo_url: url })))}
                        className="bg-white/10 hover:bg-white/15 text-white rounded-lg px-4 py-2 text-sm transition-colors"
                      >
                        {t('chooseExisting')}
                      </button>
                      <input type="file" accept="image/*" disabled={uploadingImage} onChange={handleLogoUpload} className={`${inputClass} file:mr-4 file:py-1 file:px-3 file:rounded file:border-0 file:text-xs file:bg-white/10 file:text-white hover:file:bg-white/20`} />
                    </div>
                    <input placeholder={t('pasteLogoUrl')} disabled={uploadingImage} value={formData.logo_url} onChange={e => setFormData({...formData, logo_url: e.target.value})} className={inputClass} />
                    {formData.logo_url && (
                      <img src={formData.logo_url} alt="Logo preview" className="h-20 w-20 rounded-xl border border-white/10 bg-white object-contain p-2" />
                    )}
                  </div>
                  <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-2 gap-4">
                    <Field label={t('linkedEntityId')}>
                      <input placeholder={formData.account_type === 'label' ? "label slug, optional" : "band_id, optional"} value={formData.linked_entity_id} onChange={e => setFormData({...formData, linked_entity_id: e.target.value})} className={inputClass} />
                    </Field>
                    <Field label={t('contactPerson')}>
                      <input placeholder={t('optional')} value={formData.contact_name} onChange={e => setFormData({...formData, contact_name: e.target.value})} className={inputClass} />
                    </Field>
                  </div>
                  <Field label={t('contactInfo')}>
                    <input placeholder="WeChat / Email / Phone" value={formData.contact_info} onChange={e => setFormData({...formData, contact_info: e.target.value})} className={inputClass} />
                  </Field>
                  <Field label={t('notes')}>
                    <textarea placeholder={t('notesPlaceholder')} value={formData.notes} onChange={e => setFormData({...formData, notes: e.target.value})} className={`${inputClass} min-h-28 resize-y`} />
                  </Field>
                </>
              ) : null}
              </RecordEditSection>

              {activeTab !== 'events' && !isAccountTab && (
              <RecordEditSection id="record-details" title={t('recordDetails')}>
              {activeTab === 'venues' ? (
                <>
                  <Field label={t('address')}><input required placeholder={t('address')} value={formData.address} onChange={e => setFormData({...formData, address: e.target.value})} className={inputClass} /></Field>
                  <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-2 gap-4">
                    <Field label={t('capacity')}><input type="number" min="1" step="1" placeholder={adminLanguage === "zh" ? "选填，如 500" : "Optional, e.g. 500"} value={formData.capacity} onChange={e => setFormData({...formData, capacity: e.target.value})} className={inputClass} /></Field>
                    <Field label={t('ticketUrl')}><input placeholder="e.g. ShowStart" value={formData.ticket_url} onChange={e => setFormData({...formData, ticket_url: e.target.value})} className={inputClass} /></Field>
                  </div>
                </>
              ) : activeTab === 'rehearsal_rooms' ? (
                <>
                  <Field label={t('address')}><input required placeholder={t('address')} value={formData.address} onChange={e => setFormData({...formData, address: e.target.value})} className={inputClass} /></Field>
                  <Field label={t('equipment')}><textarea placeholder="e.g. Marshall JCM900..." value={formData.equipment} onChange={e => setFormData({...formData, equipment: e.target.value})} className={`${inputClass} min-h-28 resize-y`} /></Field>
                  <Field label={t('priceInfo')}><input placeholder="e.g. 80元/小时" value={formData.price_info} onChange={e => setFormData({...formData, price_info: e.target.value})} className={inputClass} /></Field>
                </>
              ) : activeTab === 'spots' ? (
                <>
                  <Field label={t('type')}><input required placeholder="e.g. 唱片店, 摇滚酒吧" value={formData.type} onChange={e => setFormData({...formData, type: e.target.value})} className={inputClass} /></Field>
                  <Field label={t('address')}><input required placeholder={t('address')} value={formData.address} onChange={e => setFormData({...formData, address: e.target.value})} className={inputClass} /></Field>
                  <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-2 gap-4">
                    <Field label={t('businessHours')}><input placeholder={t('businessHours')} value={formData.business_hours} onChange={e => setFormData({...formData, business_hours: e.target.value})} className={inputClass} /></Field>
                    <Field label={t('socialUrl')}><input placeholder="e.g. Xiaohongshu" value={formData.social_url} onChange={e => setFormData({...formData, social_url: e.target.value})} className={inputClass} /></Field>
                  </div>
                </>
              ) : null}

              </RecordEditSection>
              )}

              {!isAccountTab && (
                <RecordEditSection id="record-description" title={activeTab === 'events' ? t('eventDescription') : t('introduction')}>
                <Field label={activeTab === 'events' ? t('eventDescription') : t('introduction')} className="[&>span]:sr-only">
                  <textarea required placeholder={activeTab === 'events' ? t('eventDescription') : t('introduction')} value={formData.intro} onChange={e => setFormData({...formData, intro: e.target.value})} className={`${inputClass} min-h-32 resize-y`} />
                </Field>
                </RecordEditSection>
              )}

              {activeTab === 'events' && (
                <RecordEditSection id="event-lineup" title={t('mainLineup')}>
                  <div>
                  </div>

                  <div className="space-y-3 border border-white/5 p-3 rounded-lg bg-black/40">
                    {eventStops.length > 1 && (
                      <Field label={adminLanguage === 'zh' ? '选择场次' : 'Select show'}>
                        <select value={lineupDay} className={compactInputClass} onChange={event => {
                          setLineupDay(Number(event.target.value));
                          setLineupBandQuery('');
                        }}>
                          {eventStops.map((day, index) => (
                            <option key={index} value={index}>{[day.label,formatStopDateTime(day.start_at)].filter(Boolean).join(" · ") || String(index + 1)}</option>
                          ))}
                        </select>
                      </Field>
                    )}
                    {lineupDay>0 && !mainLineupBandIds.length && !!formData.lineup[lineupDay-1]?.bandIds.length && <button type="button" className="text-xs text-orange-300" onClick={()=>setMainLineupBandIds([...formData.lineup[lineupDay-1].bandIds])}>{adminLanguage==="zh"?"沿用上一场阵容":"Copy previous lineup"}</button>}
                    <div className="flex flex-wrap gap-2">
                      {mainLineupBandIds.length > 0 ? mainLineupBandIds.map((bandId, bandIndex) => {
                        const band = bands.find(b => b.band_id === bandId);
                        return (
                          <div key={bandIndex} className="flex min-w-0 max-w-full wrap-anywhere items-center gap-1 bg-white/10 text-xs px-2 py-1 rounded-full text-gray-300">
                            {band ? band.name_zh || band.name : bandId}
                            <button
                              type="button"
                              onClick={() => setMainLineupBandIds(mainLineupBandIds.filter((_, i) => i !== bandIndex))}
                              className="hover:text-red-400 ml-1"
                            >
                              <X size={12}/>
                            </button>
                          </div>
                        );
                      }) : (
                        <span className="text-xs text-gray-500">{t('noMainLineup')}</span>
                      )}
                    </div>

                    <EventBandPicker
                      bands={bands} selected={mainLineupBandIds}
                      searchLabel={t('searchBand')} addLabel={t('addBand')}
                      query={lineupBandQuery} setQuery={setLineupBandQuery}
                      onAdd={id => setMainLineupBandIds([...mainLineupBandIds, id])}
                    />
                  </div>
                </RecordEditSection>
              )}

              {activeTab === 'events' && (
                <RecordEditSection id="event-stops" title={eventMode === 'single' ? t('eventInfo') : t('tourStops')}>
                  {eventMode === 'tour' && (
                    <div className="flex justify-end">
                      <button type="button" onClick={() => setFormData({...formData, stops: [...formData.stops, createEmptyStop(formData.stops.length, 'tour')]})} className="text-xs text-[#ff4e00] hover:text-[#ff6a2b] flex items-center gap-1"><Plus size={14}/> {t('addStop')}</button>
                    </div>
                  )}

                  {eventStops.map((stop, stopIndex) => (
                    <div key={stopIndex} className="space-y-3 border border-white/5 p-3 rounded-lg bg-black/40">
                      {eventMode === 'tour' && (
                        <div className="flex justify-between items-center gap-2">
                          <input value={stop.label} onChange={e => updateStop(stopIndex, { label: e.target.value })} className="bg-transparent border-b border-white/10 px-1 py-1 text-sm text-[#ff4e00] font-mono focus:outline-none focus:border-[#ff4e00] flex-1" placeholder={`${t('stopName')}，e.g. 宁波站`} />
                          <button type="button" disabled={uploadingImage || formData.stops.length <= 1} className="text-gray-500 hover:text-red-400 disabled:opacity-30" onClick={() => {
                            setLineupDay(0); setLineupBandQuery("");
                            setFormData({...formData, lineup:formData.lineup.filter((_,i)=>i!==stopIndex), stops: formData.stops.filter((_, i) => i !== stopIndex)});
                          }}><X size={14}/></button>
                        </div>
                      )}



                      <div>
                        <input
                          type="datetime-local"
                          value={toDateTimeLocalValue(stop.start_at)}
                          onChange={e => updateStop(stopIndex, { start_at: fromDateTimeLocalValue(e.target.value) })}
                          className={compactInputClass}
                        />
                      </div>

                      <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-2 gap-2">
                        <select
                          required
                          value={stop.venue_id}
                          onChange={e => {
                            updateStop(stopIndex, {
                              venue_id: e.target.value
                            });
                          }}
                          className={compactInputClass}
                        >
                          <option value="">{adminLanguage==="zh"?"选择场地":"Select Venue"}</option>
                          {venues.map(v => (
                            <option key={v.venue_id} value={v.venue_id}>{v.name_zh || v.name}</option>
                          ))}
                        </select>
                        <div className="bg-black/30 border border-white/10 rounded px-3 py-2 text-xs text-gray-400 wrap-anywhere">
                          {(() => {
                            const venue = venues.find(v => v.venue_id === stop.venue_id);
                            return venue ? `${venue.name_zh || venue.name} · ${venue.city_zh || ''}` : t('venueHint');
                          })()}
                        </div>
                      </div>

                      <input placeholder={t('priceText')} value={stop.price_text} onChange={e => updateStop(stopIndex, { price_text: e.target.value })} className={compactInputClass} />

                      <div className="space-y-2">
                        <div className="flex justify-between items-center">
                          <span className="text-xs text-gray-400">{t('tickets')}</span>
                          <button type="button" onClick={() => {
                            const nextStops = [...formData.stops];
                            nextStops[stopIndex] = {
                              ...nextStops[stopIndex],
                              tickets: [...nextStops[stopIndex].tickets, { label: '购票', url: '' }]
                            };
                            setFormData({...formData, stops: nextStops});
                          }} className="text-xs text-[#ff4e00] hover:text-[#ff6a2b] flex items-center gap-1"><Plus size={12}/> {t('addTicket')}</button>
                        </div>
                        {stop.tickets.map((ticket, ticketIndex) => (
                          <div key={ticketIndex} className="grid grid-cols-1 md:grid-cols-[0.35fr_1fr_auto] gap-2 items-center">
                            <input placeholder="Label" value={ticket.label} onChange={e => updateTicket(stopIndex, ticketIndex, { label: e.target.value })} className={compactInputClass} />
                            <input placeholder="URL" value={ticket.url} onChange={e => updateTicket(stopIndex, ticketIndex, { url: e.target.value })} className={compactInputClass} />
                            <button type="button" onClick={() => {
                              const nextStops = [...formData.stops];
                              nextStops[stopIndex] = {
                                ...nextStops[stopIndex],
                                tickets: nextStops[stopIndex].tickets.filter((_, i) => i !== ticketIndex)
                              };
                              setFormData({...formData, stops: nextStops});
                            }} className="text-gray-500 hover:text-red-400"><X size={14}/></button>
                          </div>
                        ))}
                      </div>

                      <div className="space-y-3 border-t border-white/10 pt-3">
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <label className="grid gap-2">{adminLanguage === 'zh' ? '本场海报 · 留空沿用总海报' : 'Stop poster · optional'}
                            <input type="file" accept="image/*" disabled={uploadingImage}
                              onChange={e => attachImage(e.currentTarget, poster_url => updateStop(stopIndex,{poster_url}), 'poster', stop.id || undefined)} />
                          </label>
                          {stop.poster_url && <>
                            <img alt={stop.label} src={stop.poster_url} className="h-20 rounded"/>
                            <button type="button" disabled={uploadingImage} onClick={() => updateStop(stopIndex,{poster_url:undefined})}>{adminLanguage === 'zh' ? '移除本场海报' : 'Remove poster'}</button>
                          </>}
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-xs text-gray-400">{t('recapPhotos')}</span>
                          <button type="button" onClick={() => {
                            const nextStops = [...formData.stops];
                            nextStops[stopIndex] = {
                              ...nextStops[stopIndex],
                              recap_photos: [...nextStops[stopIndex].recap_photos, { title: '', caption: '', image_url: '' }]
                            };
                            setFormData({...formData, stops: nextStops});
                          }} className="text-xs text-[#ff4e00] hover:text-[#ff6a2b] flex items-center gap-1"><Plus size={12}/> {t('addPhoto')}</button>
                        </div>

                        {stop.recap_photos.map((photo, photoIndex) => (
                          <div key={photoIndex} className="space-y-2 rounded-lg border border-white/5 bg-black/30 p-3">
                            <div className="grid grid-cols-[1fr_auto] gap-2 items-center">
                              <input placeholder={t('photoTitle')} value={photo.title} onChange={e => updateRecapPhoto(stopIndex, photoIndex, { title: e.target.value })} className={compactInputClass} />
                              <button type="button" disabled={uploadingImage} onClick={() => removeRecapPhoto(stopIndex, photoIndex)} className="text-gray-500 hover:text-red-400"><X size={14}/></button>
                            </div>
                            <input placeholder={t('caption')} value={photo.caption} onChange={e => updateRecapPhoto(stopIndex, photoIndex, { caption: e.target.value })} className={compactInputClass} />
                            <div className="grid grid-cols-1 @[35rem]/editor:grid-cols-[1fr_auto] gap-2">
                              <input placeholder={t('photoImageUrl')} disabled={uploadingImage} value={photo.image_url} onChange={e => updateRecapPhoto(stopIndex, photoIndex, { image_url: e.target.value })} className={compactInputClass} />
                              <div className="flex flex-col sm:flex-row gap-2">
                                <button
                                  type="button"
                                  onClick={() => openImageAssetPicker(url => updateRecapPhoto(stopIndex, photoIndex, { image_url: url }))}
                                  className="bg-white/10 hover:bg-white/15 text-white rounded-lg px-3 py-2 text-xs transition-colors whitespace-nowrap"
                                >
                                  {t('chooseExisting')}
                                </button>
                                <input type="file" accept="image/*" disabled={uploadingImage} onChange={e => handleRecapPhotoUpload(stopIndex, photoIndex, e)} className={`${compactInputClass} @[35rem]/editor:w-44 file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-xs file:bg-white/10 file:text-white hover:file:bg-white/20`} />
                              </div>
                            </div>
                            {photo.image_url && (
                              <img src={photo.image_url} alt={photo.title || 'Recap photo'} className="h-24 w-32 rounded-lg border border-white/10 object-cover" />
                            )}
                          </div>
                        ))}

                        <div className="space-y-2">
                          <span className="text-xs text-gray-400">{t('recapVideo')}</span>
                          <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-2 gap-2">
                            <input placeholder={t('videoTitle')} value={stop.recap_video.title} onChange={e => updateRecapVideo(stopIndex, { title: e.target.value })} className={compactInputClass} />
                            <input placeholder={t('bilibiliUrl')} value={stop.recap_video.url} onChange={e => updateRecapVideo(stopIndex, { url: e.target.value })} className={compactInputClass} />
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </RecordEditSection>
              )}

              {activeTab === 'events' && (
                <RecordEditSection id="event-qr" title={t('qrCodes')}>
                  <div className="flex justify-end">
                    <button type="button" onClick={() => setFormData({...formData, qr_codes: [...formData.qr_codes, { title: '', image_url: '' }]})} className="text-xs text-[#ff4e00] hover:text-[#ff6a2b] flex items-center gap-1"><Plus size={14}/> {t('addQr')}</button>
                  </div>

                  {formData.qr_codes.map((qrCode, qrIndex) => (
                    <div key={qrIndex} className="space-y-3 border border-white/5 p-3 rounded-lg bg-black/40">
                      <div className="flex justify-between items-center gap-2">
                        <input
                          placeholder={t('qrTitlePlaceholder')}
                          value={qrCode.title}
                          onChange={e => updateQrCode(qrIndex, { title: e.target.value })}
                          className="bg-transparent border-b border-white/10 px-1 py-1 text-sm text-[#ff4e00] font-mono focus:outline-none focus:border-[#ff4e00] flex-1"
                        />
                        <button type="button" disabled={uploadingImage} onClick={() => removeQrCode(qrIndex)} className="text-gray-500 hover:text-red-400"><X size={14}/></button>
                      </div>

                      <div className="grid grid-cols-1 @[35rem]/editor:grid-cols-[1fr_auto] gap-2">
                        <input
                          placeholder={t('qrImageUrl')}
                          disabled={uploadingImage} value={qrCode.image_url}
                          onChange={e => updateQrCode(qrIndex, { image_url: e.target.value })}
                          className={compactInputClass}
                        />
                        <div className="flex flex-col sm:flex-row gap-2">
                          <button
                            type="button"
                            onClick={() => openImageAssetPicker(url => updateQrCode(qrIndex, { image_url: url }))}
                            className="bg-white/10 hover:bg-white/15 text-white rounded-lg px-3 py-2 text-xs transition-colors whitespace-nowrap"
                          >
                            {t('chooseExisting')}
                          </button>
                          <input
                            type="file"
                            accept="image/*"
                            disabled={uploadingImage} onChange={e => handleQrImageUpload(qrIndex, e)}
                            className={`${compactInputClass} @[35rem]/editor:w-44 file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-xs file:bg-white/10 file:text-white hover:file:bg-white/20`}
                          />
                        </div>
                      </div>

                      {qrCode.image_url && (
                        <img
                          src={qrCode.image_url}
                          alt={qrCode.title || 'QR Code'}
                          className="h-24 w-24 rounded-lg border border-white/10 bg-white object-cover"
                        />
                      )}
                    </div>
                  ))}
                </RecordEditSection>
              )}

              {activeTab === 'events' && (
                <RecordEditSection id="event-json" title={t('eventJson')}>
                  <div className="flex flex-wrap justify-end gap-2">
                      <button type="button" onClick={refreshEventJson} className="text-xs bg-white/10 hover:bg-white/15 text-gray-200 rounded px-3 py-1 transition-colors">{t('generate')}</button>
                      <button type="button" disabled={uploadingImage} onClick={applyEventJson} className="text-xs bg-[#ff4e00] hover:bg-[#ff6a2b] text-white rounded px-3 py-1 transition-colors">{t('apply')}</button>
                  </div>
                  <textarea
                    aria-label={t('eventJson')}
                    placeholder={t('eventJsonPlaceholder')}
                    value={eventJsonInput}
                    onChange={e => setEventJsonInput(e.target.value)}
                    className={`${compactInputClass} h-44 resize-y font-mono`}
                  />
                </RecordEditSection>
              )}

              {!isAccountTab && (
              <RecordEditSection id="record-image" title={t('recordImage')}>
                <div className="flex items-center justify-between">
                  <span className={labelClass}>{t('imageMax')}</span>
                  <div className="flex gap-2 bg-black/50 rounded-lg p-1 border border-white/10">
                    <button
                      type="button"
                      onClick={() => setImageInputType('upload')}
                      className={`px-3 py-1 text-xs rounded-md transition-colors ${imageInputType === 'upload' ? 'bg-[#ff4e00] text-white' : 'text-gray-400 hover:text-white'}`}
                    >
                      {t('uploadFile')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setImageInputType('url')}
                      className={`px-3 py-1 text-xs rounded-md transition-colors ${imageInputType === 'url' ? 'bg-[#ff4e00] text-white' : 'text-gray-400 hover:text-white'}`}
                    >
                      {t('imageUrl')}
                    </button>
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  {imageInputType === 'upload' ? (
                    <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-[auto_1fr] gap-2">
                      <button
                        type="button"
                        onClick={() => openImageAssetPicker(url => setFormData(prev => ({ ...prev, image_url: url })))}
                        className="bg-white/10 hover:bg-white/15 text-white rounded-lg px-4 py-2 text-sm transition-colors"
                      >
                        {t('chooseExisting')}
                      </button>
                      <input type="file" accept="image/*" disabled={uploadingImage} onChange={handleImageUpload} className={`${inputClass} file:mr-4 file:py-1 file:px-3 file:rounded file:border-0 file:text-xs file:bg-white/10 file:text-white hover:file:bg-white/20`} />
                    </div>
                  ) : (
                    <input placeholder={t('imageUrlPlaceholder')} disabled={uploadingImage} value={formData.image_url} onChange={e => setFormData({...formData, image_url: e.target.value})} className={inputClass} />
                  )}
                </div>
                {formData.image_url && (
                  <div className="mt-2 relative inline-block">
                    <img src={formData.image_url} alt="Preview" className="h-20 w-auto rounded border border-white/10 object-cover" />
                    <button
                      type="button"
                      disabled={uploadingImage} onClick={handleRemoveImage}
                      className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1 hover:bg-red-600 shadow-lg transition-colors"
                      title="Remove Image"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
              </RecordEditSection>
              )}

              {activeTab !== 'events' && activeTab !== 'accounts' && (
                <RecordEditSection id="record-contact" title={t('contactInfo')}>
                <div className="grid grid-cols-1 @[32rem]/editor:grid-cols-[0.35fr_1fr] gap-4">
                  <Field label={t('contactType')}>
                    <select
                      value={contactType}
                      onChange={e => setContactType(e.target.value as typeof contactType)}
                      className={inputClass}
                    >
                      <option value="">{t('optional')}</option>
                      {Object.entries(contactMethods).map(([key, method]) => <option key={key} value={key}>{method.label}</option>)}
                    </select>
                  </Field>
                  <Field label={t('contactInfo')}>
                    <input
                      placeholder={t('optional')}
                      value={contactValue}
                      onChange={e => { if (!contactType && e.target.value) setContactType('wechat'); setContactValue(e.target.value); }}
                      className={inputClass}
                    />
                  </Field>
                </div>
                </RecordEditSection>
              )}
              
              </>}
              <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-end gap-2 rounded-lg border border-white/12 bg-[#171311]/95 px-3 py-2.5 shadow-lg backdrop-blur">
                {message && <p role={message.type === 'error' ? 'alert' : 'status'} className={`mr-auto min-w-0 break-words text-xs ${message.type === 'success' ? 'text-emerald-300' : 'text-orange-200'}`}>{message.text}</p>}
                <button type="submit" disabled={savingForm || uploadingImage || (activeTab === 'bands' && isAdmin && !bandHubReady)} className="rounded-lg bg-[#ff4e00] px-4 py-2 text-sm font-semibold text-white hover:bg-[#ff4e00]/90 disabled:opacity-50">
                  {savingForm ? t('savingRecord') : isEditing ? t('saveChanges') : t('add')}
                </button>
                {(isEditing || isAccountTab) && (
                  <button type="button" disabled={savingForm || uploadingImage} onClick={() => isAccountTab ? setAccountEditorOpen(false) : resetForm()} className="rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white hover:bg-white/20 disabled:opacity-50">
                    {t('cancel')}
                  </button>
                )}
              </div>
            </form>
            {isAccountTab && assetPicker}
          </Editor>

        </div>
        )}
          </section>
        </div>
      </div>

      {BulkImportModal && <BulkImportModal
        canManageLinks={isAdmin}
        isOpen
        onClose={() => setBulkImportModal(null)}
        activeTab={activeTab}
        currentList={currentList}
        locations={locations}
        token={token}
        onPartialImport={fetchData}
        onImportComplete={() => {
          setBulkImportModal(null);
          fetchData();
          showMessage('Bulk import successful', 'success');
        }}
      />}

      {!isAccountTab && assetPicker}
    </div>
  );
}
