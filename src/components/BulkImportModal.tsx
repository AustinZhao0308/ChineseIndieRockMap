import { compressImageForUpload } from "../lib/imageCompression";
import { selectedGenres } from "../genres/selection";
import GenrePicker from "../genres/GenrePicker";
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { X, Upload, Download, AlertCircle, CheckCircle2, Image as ImageIcon, Edit2, Trash2 } from 'lucide-react';
import Papa from 'papaparse';
import { parseMapContact, contactMethods, submissionLinks } from '../lib/mapSubmissions';
import { readCatalogLinks } from '../lib/releases';
import ImageAssetPicker from './ImageAssetPicker';
import MusicLinksEditor from './MusicLinksEditor';
import { RecordEditSection } from './RecordEditSection';

interface BulkImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: string;
  currentList: any[];
  locations: any[];
  token: string;
  canManageLinks: boolean;
  onImportComplete: () => void;
  onPartialImport?: () => void;
}

const fieldLabels: Record<string, { en: string; zh: string }> = {
  band_id: { en: 'Band ID', zh: '乐队 ID' },
  venue_id: { en: 'Venue ID', zh: '场地 ID' },
  room_id: { en: 'Room ID', zh: '排练室 ID' },
  spot_id: { en: 'Spot ID', zh: '地点 ID' },
  slug: { en: 'Slug', zh: '链接标识' },
  title: { en: 'Event Title', zh: '活动标题' },
  name: { en: 'Name', zh: '名称' },
  name_zh: { en: 'Chinese Name', zh: '中文名' },
  province_zh: { en: 'Province', zh: '省份' },
  city_zh: { en: 'City', zh: '城市' },
  intro: { en: 'Introduction', zh: '介绍' },
  contact_info: { en: 'Contact Info', zh: '联系方式' },
  image_url: { en: 'Image URL', zh: '图片链接' },
  genre: { en: 'Genre', zh: '风格' },
  netease_url: { en: 'NetEase URL', zh: '网易云链接' },
  xiaohongshu_url: { en: 'Xiaohongshu URL', zh: '小红书链接' },
  address: { en: 'Address', zh: '地址' },
  capacity: { en: 'Capacity', zh: '容量' },
  ticket_url: { en: 'Ticket URL', zh: '购票链接' },
  equipment: { en: 'Equipment', zh: '设备' },
  price_info: { en: 'Price Info', zh: '价格信息' },
  type: { en: 'Type', zh: '类型' },
  business_hours: { en: 'Business Hours', zh: '营业时间' },
  social_url: { en: 'Social URL', zh: '社交链接' },
  date_str: { en: 'Date', zh: '日期' },
  location: { en: 'Location', zh: '地点' }
};

const getFieldLabel = (field: string, activeTab?: string) => {
  if (field === 'intro' && activeTab === 'events') return 'Event Description / 活动介绍';
  const label = fieldLabels[field];
  return label ? `${label.en} / ${label.zh}` : field;
};

const normalizeHeaderName = (value: string) => value.replace(/^\uFEFF/, '').trim().toLowerCase();

const headerFields = new Map([['main_title', 'name_zh'], ['subtitle', 'name']]);
for (const [field, { en, zh }] of Object.entries(fieldLabels)) {
  const aliases = [field, en, zh, `${en} / ${zh}`, `${en}/${zh}`];
  if (field === 'intro') aliases.push('Event Description', '活动介绍', 'Event Description / 活动介绍', 'Event Description/活动介绍');
  for (const alias of aliases) headerFields.set(normalizeHeaderName(alias), field);
}

const resourceIds: Record<string, string> = {
  bands: 'band_id', venues: 'venue_id', rehearsal_rooms: 'room_id', spots: 'spot_id', events: 'slug'
};

type RegionName = { en: string; zh: string };

function findRegion<T extends RegionName>(options: T[], id?: string, name?: string) {
  const byId = id && options.find(option => option.en === id.trim());
  // Never match the first province/city through includes("") for ID-only CSVs.
  if (!name?.trim()) return byId || undefined;
  const clean = (value: string) => value.trim().replace(/(省|市|县|维吾尔自治区|壮族自治区|回族自治区|自治区|特别行政区|自治州|地区|盟|区)$/, '');
  const short = clean(name);
  let matches = options.filter(option => option.zh === name.trim());
  if (!matches.length && short) matches = options.filter(option => clean(option.zh) === short);
  if (!matches.length && short) {
    matches = options.filter(option => option.zh.includes(short) || short.includes(option.zh));
  }
  if (id) return byId && matches.includes(byId) ? byId : undefined;
  return matches.length === 1 ? matches[0] : undefined;
}

// A timeout after a write does not mean the server rejected it. Stop this
// batch and let the editor verify the record before explicitly retrying.
class ImportStopped extends Error {}

async function postImport(url: string, body: BodyInit, token: string, session: AbortSignal) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timeout = window.setTimeout(cancel, 60000);
  session.addEventListener('abort', cancel, { once: true });
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (!data || response.status >= 500 || [401, 403, 429].includes(response.status)) {
      throw new ImportStopped(data?.error || '未收到正常响应，请先核对后台记录。');
    }
    if (!response.ok) throw new Error(data.error || '提交失败。');
    return data;
  } catch (error) {
    if (controller.signal.aborted || error instanceof TypeError) {
      throw new ImportStopped('连接中断，请先核对后台记录。');
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
    session.removeEventListener('abort', cancel);
  }
}

export default function BulkImportModal(props: BulkImportModalProps) {
  if (!props.isOpen || !Object.hasOwn(resourceIds, props.activeTab)) return null;
  return <ImportSession key={props.activeTab} {...props} />;
}

function ImportSession({ onClose, activeTab, currentList, locations, token, canManageLinks, onImportComplete, onPartialImport }: BulkImportModalProps) {
  const [parsedData, setParsedData] = useState<any[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState({ total: 0, current: 0, success: 0, failed: 0 });
  const [editingRowIndex, setEditingRowIndex] = useState<number | null>(null);
  const [editFormData, setEditFormData] = useState<any>(null);
  const linksForm = useRef<HTMLFormElement>(null);
  const [imageInputType, setImageInputType] = useState<'upload' | 'url'>('upload');
  const [contactType, setContactType] = useState<keyof typeof contactMethods>('wechat');
  const [contactEdited, setContactEdited] = useState(false);
  const [contactValue, setContactValue] = useState('');
  const [isImageAssetPickerOpen, setIsImageAssetPickerOpen] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [fileError, setFileError] = useState('');
  const [imageError, setImageError] = useState('');
  const session = useRef<AbortController | null>(null);
  const importing = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    return () => controller.abort();
  }, []);
  const idField = resourceIds[activeTab];
  const nameField = activeTab === 'events' ? 'title' : 'name_zh';
  const existing = useMemo(() => ({
    names: new Set(currentList.map(item => item[nameField]?.trim()).filter(Boolean)),
    ids: new Set(currentList.map(item => item[idField]).filter(Boolean)),
  }), [currentList, nameField, idField]);

  const getColumnsForTab = () => {
    const common = ['name', 'name_zh', 'province_zh', 'city_zh', 'intro', 'contact_info', 'image_url'];
    switch (activeTab) {
      case 'bands': return ['band_id', 'name', 'name_zh', 'province_zh', 'city_zh', 'intro', 'contact_info', 'image_url', 'genre', 'netease_url', 'xiaohongshu_url'];
      case 'venues': return ['venue_id', ...common, 'address', 'capacity', 'ticket_url'];
      case 'rehearsal_rooms': return ['room_id', ...common, 'address', 'equipment', 'price_info'];
      case 'spots': return ['spot_id', ...common, 'address', 'type', 'business_hours', 'social_url'];
      case 'events': return ['title', 'date_str', 'location', 'intro', 'image_url'];
      default: return common;
    }
  };

  const downloadTemplate = () => {
    const cols = getColumnsForTab().map(field => getFieldLabel(field, activeTab));
    const csv = Papa.unparse([cols]);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' }); // Add BOM for Excel
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${activeTab}_template.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const signal = session.current?.signal;
    if (!file || !signal || parsing || importing.current) return;
    setFileError('');
    setParsing(true);
    Papa.parse(file, {
      header: true,
      transformHeader: header => headerFields.get(normalizeHeaderName(header)) ?? header.trim(),
      skipEmptyLines: 'greedy',
      complete: results => {
        if (signal.aborted) return;
        setParsing(false);
        const malformed = results.errors.find(error => error.code !== 'TooFewFields');
        if (malformed || !results.data.length || Object.keys(results.meta.renamedHeaders ?? {}).length) {
          setParsedData([]);
          setFileError(malformed ? `请检查 CSV 格式，${malformed.message}` : '文件为空或列名重复，请核对模板。');
          return;
        }
        setParsedData(validateBatch(results.data.map(row =>
          Object.fromEntries(Object.entries(row).filter(([key]) => !key.startsWith('_') && key !== 'band_hub'))
        )));
      },
      error: () => {
        if (signal.aborted) return;
        setParsing(false);
        setParsedData([]);
        setFileError('无法读取文件，请重新选择。');
      }
    });
    e.currentTarget.value = '';
  };

  const validateRow = (source: any, known = existing) => {
    const row = { ...source };
    for (const key of [nameField, idField, 'name', 'province_id', 'city_id', 'province_zh', 'city_zh']) {
      if (typeof row[key] === 'string') row[key] = row[key].trim();
    }
    const errors: string[] = [];
    const fieldErrors: Record<string, string> = {};
    let status: 'valid' | 'error' | 'duplicate' | 'imported' = 'valid';
    
    if (activeTab !== 'events' && !row[idField]) {
      const slug = (row.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      if (slug || row.name_zh) row[idField] = slug || `id-${Math.random().toString(36).slice(2, 11)}`;
      else {
        errors.push(`Missing required field: ${idField}`);
        fieldErrors[idField] = 'Required';
        status = 'error';
      }
    }

    if (!row[nameField]) {
      errors.push(`Missing required field: ${getFieldLabel(nameField, activeTab)}`);
      fieldErrors[nameField] = 'Required';
      status = 'error';
    }
    if (activeTab !== 'events' && !row.name) {
      errors.push(`Missing required field: ${getFieldLabel('name', activeTab)}`);
      fieldErrors.name = 'Required';
      status = 'error';
    }

    // Check tab-specific required fields
    const checkRequired = (field: string, label: string) => {
      if (!String(row[field] ?? '').trim()) {
        errors.push(`Missing required field: ${label}`);
        fieldErrors[field] = 'Required';
        status = 'error';
      }
    };

    checkRequired('intro', getFieldLabel('intro', activeTab));

    if (activeTab === 'bands') {
      // Only rows edited in the link picker have a draft. Preserve untouched CSV fields.
      if (row._links) {
        try {
          const links = readCatalogLinks(row._links, true, []);
          row._links = links;
          row.netease_url = links.find(link => link.platform === 'netease')?.url ?? '';
          row.xiaohongshu_url = links.find(link => link.platform === 'xiaohongshu')?.url ?? '';
        } catch (error) {
          fieldErrors.links = (error as Error).message;
          errors.push(fieldErrors.links);
          status = 'error';
        }
      }
      checkRequired('genre', getFieldLabel('genre', activeTab));
      if (row.genre) {
        try { row.genre = selectedGenres(row.genre); }
        catch (error) {
          fieldErrors.genre = (error as Error).message;
          errors.push(fieldErrors.genre);
          status = 'error';
        }
      }
    } else if (activeTab === 'venues') {
      checkRequired('address', getFieldLabel('address', activeTab));
      checkRequired('capacity', getFieldLabel('capacity', activeTab));
    } else if (activeTab === 'rehearsal_rooms') {
      checkRequired('address', getFieldLabel('address', activeTab));
      checkRequired('equipment', getFieldLabel('equipment', activeTab));
      checkRequired('price_info', getFieldLabel('price_info', activeTab));
    } else if (activeTab === 'spots') {
      checkRequired('type', getFieldLabel('type', activeTab));
      checkRequired('address', getFieldLabel('address', activeTab));
      checkRequired('business_hours', getFieldLabel('business_hours', activeTab));
    } else if (activeTab === 'events') {
      checkRequired('date_str', getFieldLabel('date_str', activeTab));
      checkRequired('location', getFieldLabel('location', activeTab));
    }

    for (const [field, seen] of [[nameField, known.names], [idField, known.ids]] as const) {
      const key = row[field];
      if (key && seen.has(key)) {
        errors.push(`重复的${fieldLabels[field].zh} · ${key}`);
        fieldErrors[field] = 'Duplicate';
        status = 'duplicate';
      }
    }

    // Resolve Province and City IDs
    if (activeTab !== 'events') {
      if (row.province_zh || row.province_id) {
        const prov = findRegion(locations, row.province_id, row.province_zh);

        if (prov) {
          row.province_id = prov.en;
          row.province_zh = prov.zh; // Normalize to standard name
          
          if (row.city_zh || row.city_id) {
            const city = findRegion(prov.cities, row.city_id, row.city_zh);

            if (city) {
              row.city_id = city.en;
              row.city_zh = city.zh; // Normalize to standard name
            } else {
              errors.push(`City "${row.city_zh || row.city_id}" not found in province "${prov.zh}"`);
              fieldErrors.city_id = 'Invalid City';
              status = 'error';
            }
          } else {
            errors.push('Missing city');
            fieldErrors.city_id = 'Required';
            status = 'error';
          }
        } else {
          errors.push(`Province "${row.province_zh || row.province_id}" not found`);
          fieldErrors.province_id = 'Invalid Province';
          status = 'error';
        }
      } else {
        errors.push('Missing province');
        fieldErrors.province_id = 'Required';
        status = 'error';
      }
    }

    return { ...row, _status: status, _errors: errors, _fieldErrors: fieldErrors };
  };

  function reserve(row: any, known: typeof existing) {
    if (row[nameField]) known.names.add(row[nameField].trim());
    if (row[idField]) known.ids.add(row[idField]);
  }

  // Already imported rows and server errors must not become valid again when
  // the user edits or removes an unrelated row after a partial import.
  function validateBatch(rows: any[]) {
    const known = { names: new Set(existing.names), ids: new Set(existing.ids) };
    for (const row of rows) if (row._status === 'imported') reserve(row, known);
    return rows.map(row => {
      if (row._status === 'imported' || row._failed) return row;
      const checked = validateRow(row, known);
      if (checked._status === 'valid') reserve(checked, known);
      return checked;
    });
  }

  const editIndex = useMemo(() => {
    if (editingRowIndex == null) return existing;
    const known = { names: new Set(existing.names), ids: new Set(existing.ids) };
    parsedData.forEach((row, idx) => {
      if (idx !== editingRowIndex && ['valid', 'imported'].includes(row._status)) reserve(row, known);
    });
    return known;
  }, [existing, editingRowIndex, parsedData, nameField, idField]);

  const editValidation = editingRowIndex !== null && editFormData ? validateRow(editFormData, editIndex) : null;
  const isEditValid = editValidation?._status === 'valid' && !uploading;
  const fieldErrors = editValidation?._fieldErrors || {};

  const handleEditRow = (index: number) => {
    setEditingRowIndex(index);
    setFileError('');
    const row = parsedData[index];
    setEditFormData(row);
    setImageError('');
    setImageInputType(row.image_url && !row.image_url.startsWith('/uploads/') ? 'url' : 'upload');
    const normalized = String(row.contact_info || '').replace(/^(wechat|email|phone|other):\s*/i, (_, method) => method.toLowerCase() + ':');
    const contact = parseMapContact(normalized);
    setContactType(contact.method || 'wechat');
    setContactValue(contact.value);
    setContactEdited(false);
  };

  const handleSaveEdit = () => {
    if (editingRowIndex === null || !isEditValid) return;
    if (linksForm.current && !linksForm.current.reportValidity()) return;
    const edited = { ...editValidation, _failed: false };
    if (activeTab !== 'events' && contactEdited) {
      edited.contact_info = contactValue.trim() ? `${contactType}:${contactValue.trim()}` : '';
    }
    setParsedData(validateBatch(parsedData.map((row, idx) => idx === editingRowIndex ? edited : row)));
    setEditingRowIndex(null);
    setEditFormData(null);
  };

  const handleDeleteRow = (index: number) => {
    setParsedData(validateBatch(parsedData.filter((_, idx) => idx !== index)));
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const signal = session.current?.signal;
    if (!file || !signal || uploading) return;
    e.currentTarget.value = '';
    setUploading(true);
    setImageError('');
    const formData = new FormData();
    try {
      formData.append('image', await compressImageForUpload(file));
      const data = await postImport('/api/upload', formData, token, signal);
      if (!data.url) throw new Error('图片上传失败。');
      if (!signal.aborted) setEditFormData((current: any) => ({ ...current, image_url: data.url }));
    } catch (err) {
      if (!signal.aborted) setImageError((err as Error).message);
    } finally {
      if (!signal.aborted) setUploading(false);
    }
  };

  const executeImport = async () => {
    const signal = session.current?.signal;
    if (!signal || signal.aborted || importing.current || parsing) return;
    const rows = validateBatch(parsedData);
    const pending = rows.flatMap((row, index) => row._status === 'valid' ? [index] : []);
    setParsedData(rows.slice());
    if (!pending.length) return;
    importing.current = true;
    setIsImporting(true);
    const endpoint = activeTab === 'events' ? '/api/featured_events' : `/api/${activeTab}`;
    let success = 0;
    let failed = 0;
    let lastUpdate = performance.now();
    setImportProgress({ total: pending.length, current: 0, success, failed });
    for (const index of pending) {
      if (signal.aborted) return;
      const row = rows[index];
      const payload = Object.fromEntries(Object.entries(row).filter(([key]) => !key.startsWith('_')));
      if (activeTab === 'bands' && canManageLinks && row._links) payload.band_hub = { links: row._links };
      if (activeTab === 'events') {
        payload.description ??= payload.intro;
        payload.address ??= '';
      }
      try {
        const data = await postImport(endpoint, JSON.stringify(payload), token, signal);
        if (!Number.isSafeInteger(data.id)) throw new ImportStopped('未收到新增编号，请核对后台后再试。');
        success++;
        rows[index] = { ...row, _status: 'imported' };
      } catch (error) {
        if (signal.aborted) return;
        failed++;
        rows[index] = { ...row, _status: 'error', _failed: true, _errors: [(error as Error).message] };
        if (error instanceof ImportStopped) break;
      }
      if (signal.aborted) return;
      if (performance.now() - lastUpdate >= 100) {
        setParsedData(rows.slice());
        setImportProgress({ total: pending.length, current: success + failed, success, failed });
        lastUpdate = performance.now();
      }
    }
    importing.current = false;
    setIsImporting(false);
    setParsedData(rows);
    if (success > 0 && rows.every(row => row._status === 'imported')) {
      onImportComplete();
    } else {
      if (success) onPartialImport?.();
      const remaining = pending.length - success - failed;
      setFileError(`已导入 ${success} 条，待核对 ${failed} 条。${remaining ? '还有 ' + remaining + ' 条尚未提交。' : ''}已导入的不会再次提交。`);
    }
  };

  const counts = useMemo(() => parsedData.reduce((totals, row) => {
    totals[row._status]++;
    return totals;
  }, { valid: 0, duplicate: 0, error: 0, imported: 0 }), [parsedData]);

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div role="dialog" aria-label="批量导入" inert={editingRowIndex != null} className="bg-[#1a1a1a] border border-white/10 rounded-2xl w-full max-w-6xl max-h-[90dvh] flex flex-col overflow-y-auto">
        <div className="flex justify-between items-center p-6 border-b border-white/10">
          <h2 className="min-w-0 break-words text-lg sm:text-2xl font-serif text-white">Bulk Import {activeTab.replaceAll('_', ' ')}</h2>
          <button onClick={onClose} aria-label="关闭导入" disabled={isImporting} className="text-gray-400 disabled:opacity-40 hover:text-white transition-colors">
            <X size={24} />
          </button>
        </div>

        <div className="p-4 sm:p-6 flex-1 min-h-0 flex flex-col">
          {/* Controls */}
          <div className="flex flex-wrap gap-3 mb-4">
            <button 
              onClick={downloadTemplate}
              className="flex items-center gap-2 bg-white/10 hover:bg-white/20 text-white px-4 py-2 rounded-lg transition-colors text-sm"
            >
              <Download size={16} /> Download CSV Template
            </button>
            <label className="flex items-center gap-2 bg-[#ff4e00] hover:bg-[#ff4e00]/90 text-white px-4 py-2 rounded-lg transition-colors cursor-pointer text-sm">
              <Upload size={16} /> Upload CSV File
              <input type="file" accept=".csv" className="hidden" disabled={parsing || isImporting} onChange={handleFileUpload} />
            </label>
          </div>

          {parsing && <p role="status" className="mb-3 text-sm text-white/75">正在读取表格…</p>}
          {fileError && <p role="alert" className="mb-3 text-sm text-orange-300 [overflow-wrap:anywhere]">{fileError}</p>}
          {/* Preview Table */}
          {parsedData.length > 0 && (
            <div className="flex-1 min-h-28 overflow-auto border border-white/10 rounded-lg bg-black/30 custom-scrollbar relative">
              <table className="block w-full text-left text-sm text-gray-300 md:table">
                <thead className="hidden md:table-header-group text-xs text-gray-300 uppercase bg-[#242424] sticky top-0 z-10">
                  <tr>
                    <th className="px-4 py-3">Status / 状态</th>
                    <th className="px-4 py-3">{activeTab === 'events' ? getFieldLabel('title', activeTab) : getFieldLabel('name_zh', activeTab)}</th>
                    {activeTab !== 'events' && <th className="px-4 py-3">Location / 地区</th>}
                    <th className="px-4 py-3">Image / 图片</th>
                    <th className="px-4 py-3 text-right">Actions / 操作</th>
                  </tr>
                </thead>
                <tbody className="block md:table-row-group">
                  {parsedData.map((row, idx) => (
                    <tr key={idx} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-b border-white/5 p-3 md:table-row hover:bg-white/5">
                      <td className="md:px-4 md:py-3">
                        {row._status === 'valid' && <span className="flex items-center gap-1 text-green-400"><CheckCircle2 size={14} /> Valid</span>}
                        {row._status === 'imported' && <span className="flex items-center gap-1 text-blue-400"><CheckCircle2 size={14} /> Imported</span>}
                        {(row._status === 'error' || row._status === 'duplicate') && (
                          <div className={row._status === 'error' ? 'text-red-300' : 'text-yellow-300'}>
                            <span className="flex items-center gap-1">
                              <AlertCircle size={14} /> {row._status === 'error' ? 'Error' : 'Skip (Exists)'}
                            </span>
                            {row._errors.map((message: string, index: number) => (
                              <div key={index} className="mt-1 max-w-72 text-xs [overflow-wrap:anywhere]">{message}</div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="row-start-1 md:px-4 md:py-3 max-w-80 font-medium text-white [overflow-wrap:anywhere]">
                        {activeTab === 'events' ? row.title : (row.name_zh || row.name)}
                      </td>
                      {activeTab !== 'events' && (
                        <td className="row-start-2 md:px-4 md:py-3 [overflow-wrap:anywhere]">{row.province_zh || row.province_id} {row.city_zh || row.city_id}</td>
                      )}
                      <td className="col-start-2 row-start-1 justify-self-end md:px-4 md:py-3">
                        {row.image_url ? (
                          <img loading="lazy" decoding="async" src={row.image_url} alt="preview" className="w-8 h-8 object-cover rounded" />
                        ) : (
                          <span className="text-gray-500 text-xs">No image</span>
                        )}
                      </td>
                      <td className="col-start-2 row-start-2 md:px-4 md:py-3 text-right">
                        <button disabled={isImporting || parsing || row._status === 'imported'} aria-label={`编辑第 ${idx+1} 行`} onClick={() => handleEditRow(idx)} className="text-blue-400 hover:text-blue-300 p-2 md:p-1 mr-2 disabled:opacity-35">
                          <Edit2 size={16} />
                        </button>
                        <button disabled={isImporting || parsing || row._status === 'imported'} aria-label={`移除第 ${idx+1} 行`} onClick={() => handleDeleteRow(idx)} className="text-red-400 hover:text-red-300 p-2 md:p-1 disabled:opacity-35">
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Import Summary & Action */}
          {parsedData.length > 0 && !isImporting && (
            <div className="mt-4 flex flex-wrap gap-3 items-center justify-between bg-white/5 p-3 rounded-lg">
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <span className="text-white">Total: <strong>{parsedData.length}</strong></span>
                <span className="text-green-400">Valid: <strong>{counts.valid}</strong></span>
                {counts.imported > 0 && <span className="text-blue-300">Imported: <strong>{counts.imported}</strong></span>}
                <span className="text-yellow-400">Skip: <strong>{counts.duplicate}</strong></span>
                <span className="text-red-400">Errors: <strong>{counts.error}</strong></span>
              </div>
              <button 
                onClick={executeImport}
                disabled={parsing || counts.valid === 0}
                className="bg-[#ff4e00] hover:bg-[#ff4e00]/90 disabled:opacity-50 disabled:cursor-not-allowed text-white px-6 py-2 rounded-lg font-medium transition-colors"
              >
                Import Valid Rows
              </button>
            </div>
          )}

          {/* Importing Progress */}
          {isImporting && (
            <div className="mt-6 bg-white/5 p-6 rounded-lg text-center">
              <h3 className="text-lg font-medium text-white mb-2">Importing...</h3>
              <div className="w-full bg-black/50 rounded-full h-2 mb-4 overflow-hidden">
                <div 
                  className="bg-[#ff4e00] h-2 motion-safe:transition-[width] motion-safe:duration-100"
                  style={{ width: `${(importProgress.current / importProgress.total) * 100}%` }}
                ></div>
              </div>
              <p className="text-sm text-gray-400">
                Processed {importProgress.current} of {importProgress.total}
              </p>
              {importProgress.current === importProgress.total && (
                <div className="mt-4 flex justify-center gap-4 text-sm">
                  <span className="text-green-400">Success: {importProgress.success}</span>
                  <span className="text-red-400">Failed: {importProgress.failed}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Edit Row Modal */}
      {editingRowIndex !== null && editFormData && (
        <div className="fixed inset-0 bg-black/90 z-[60] flex items-center justify-center p-2 sm:p-4">
          <div className="bg-[#1a1a1a] border border-white/10 rounded-xl w-full max-w-2xl max-h-[90dvh] overflow-y-auto p-2 sm:p-6">
            <h3 className="text-xl font-medium text-white mb-4">Edit Row Data</h3>
            
            <div className="space-y-4 max-h-[60vh] overflow-y-auto sm:pr-2 custom-scrollbar">
              {/* Image Upload Section */}
              <div className="bg-black/30 p-4 rounded-lg border border-white/5">
                <label className="block text-sm text-gray-400 mb-2">Image / 图片</label>
                <div className="flex gap-4 mb-3">
                  <button type="button" onClick={() => setImageInputType('upload')} className={`text-sm px-3 py-1 rounded ${imageInputType === 'upload' ? 'bg-[#ff4e00] text-white' : 'bg-white/10 text-gray-400'}`}>Upload</button>
                  <button type="button" disabled={uploading} onClick={() => setImageInputType('url')} className={`text-sm px-3 py-1 rounded ${imageInputType === 'url' ? 'bg-[#ff4e00] text-white' : 'bg-white/10 text-gray-400'}`}>URL</button>
                </div>
                {uploading && <p role="status" className="text-sm text-white/75">正在上传图片…</p>}
                {imageError && <p role="alert" className="text-sm text-orange-300">{imageError}</p>}
                {imageInputType === 'upload' ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={uploading} onClick={() => setIsImageAssetPickerOpen(true)}
                      className="flex items-center gap-2 bg-white/10 hover:bg-white/20 text-white px-4 py-2 rounded cursor-pointer text-sm transition-colors"
                    >
                      <ImageIcon size={16} /> Choose Existing
                    </button>
                    <label className="flex items-center gap-2 bg-white/10 hover:bg-white/20 text-white px-4 py-2 rounded cursor-pointer text-sm transition-colors">
                      <ImageIcon size={16} /> Choose Image
                      <input type="file" accept="image/*" className="hidden" disabled={uploading} onChange={handleImageUpload} />
                    </label>
                    {editFormData.image_url && <img src={editFormData.image_url} alt="preview" className="h-10 w-10 object-cover rounded" />}
                  </div>
                ) : (
                  <input
                    type="text"
                    value={editFormData.image_url || ''}
                    onChange={(e) => setEditFormData({...editFormData, image_url: e.target.value})}
                    placeholder="https://example.com/image.jpg"
                    className="w-full bg-black/50 border border-white/10 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-[#ff4e00]"
                  />
                )}
              </div>

              {/* Dynamic Fields */}
              <div className="grid grid-cols-2 gap-4">
                {/* Location Dropdowns */}
                {activeTab !== 'events' && (
                  <>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('province_zh', activeTab)}</label>
                      <select
                        value={editFormData.province_id || ''}
                        onChange={(e) => {
                          const prov = locations.find(p => p.en === e.target.value);
                          setEditFormData({...editFormData, province_id: prov?.en, province_zh: prov?.zh, city_id: '', city_zh: ''});
                        }}
                        className={`w-full bg-black/50 border ${fieldErrors.province_id ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`}
                      >
                        <option value="" disabled>Select Province</option>
                        {locations.map(p => (
                          <option key={p.en} value={p.en}>{p.zh} ({p.en})</option>
                        ))}
                      </select>
                      {fieldErrors.province_id && <span className="text-red-500 text-xs mt-1">{fieldErrors.province_id}</span>}
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('city_zh', activeTab)}</label>
                      <select
                        value={editFormData.city_id || ''}
                        onChange={(e) => {
                          const prov = locations.find(p => p.en === editFormData.province_id);
                          const city = prov?.cities.find((c: any) => c.en === e.target.value);
                          setEditFormData({...editFormData, city_id: city?.en, city_zh: city?.zh});
                        }}
                        disabled={!editFormData.province_id}
                        className={`w-full bg-black/50 border ${fieldErrors.city_id ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white disabled:opacity-50 focus:outline-none`}
                      >
                        <option value="" disabled>Select City</option>
                        {editFormData.province_id && locations.find(p => p.en === editFormData.province_id)?.cities.map((c: any) => (
                          <option key={c.en} value={c.en}>{c.zh} ({c.en})</option>
                        ))}
                      </select>
                      {fieldErrors.city_id && <span className="text-red-500 text-xs mt-1">{fieldErrors.city_id}</span>}
                    </div>
                  </>
                )}

                {/* IDs */}
                {activeTab === 'bands' && (
                  <div className="col-span-2">
                    <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('band_id', activeTab)}</label>
                    <input type="text" value={editFormData.band_id || ''} onChange={e => setEditFormData({...editFormData, band_id: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.band_id ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                    {fieldErrors.band_id && <span className="text-red-500 text-xs mt-1">{fieldErrors.band_id}</span>}
                  </div>
                )}
                {activeTab === 'venues' && (
                  <div className="col-span-2">
                    <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('venue_id', activeTab)}</label>
                    <input type="text" value={editFormData.venue_id || ''} onChange={e => setEditFormData({...editFormData, venue_id: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.venue_id ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                    {fieldErrors.venue_id && <span className="text-red-500 text-xs mt-1">{fieldErrors.venue_id}</span>}
                  </div>
                )}
                {activeTab === 'rehearsal_rooms' && (
                  <div className="col-span-2">
                    <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('room_id', activeTab)}</label>
                    <input type="text" value={editFormData.room_id || ''} onChange={e => setEditFormData({...editFormData, room_id: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.room_id ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                    {fieldErrors.room_id && <span className="text-red-500 text-xs mt-1">{fieldErrors.room_id}</span>}
                  </div>
                )}
                {activeTab === 'spots' && (
                  <div className="col-span-2">
                    <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('spot_id', activeTab)}</label>
                    <input type="text" value={editFormData.spot_id || ''} onChange={e => setEditFormData({...editFormData, spot_id: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.spot_id ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                    {fieldErrors.spot_id && <span className="text-red-500 text-xs mt-1">{fieldErrors.spot_id}</span>}
                  </div>
                )}

                {/* Events */}
                {activeTab === 'events' && (
                  <>
                    <div className="col-span-2">
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('title', activeTab)}</label>
                      <input type="text" value={editFormData.title || ''} onChange={e => setEditFormData({...editFormData, title: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.title ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.title && <span className="text-red-500 text-xs mt-1">{fieldErrors.title}</span>}
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('date_str', activeTab)}</label>
                      <input type="text" value={editFormData.date_str || ''} onChange={e => setEditFormData({...editFormData, date_str: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.date_str ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.date_str && <span className="text-red-500 text-xs mt-1">{fieldErrors.date_str}</span>}
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('location', activeTab)}</label>
                      <input type="text" value={editFormData.location || ''} onChange={e => setEditFormData({...editFormData, location: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.location ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.location && <span className="text-red-500 text-xs mt-1">{fieldErrors.location}</span>}
                    </div>
                  </>
                )}

                {/* Common Names */}
                {activeTab !== 'events' && (
                  <>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('name', activeTab)}</label>
                      <input type="text" value={editFormData.name || ''} onChange={e => setEditFormData({...editFormData, name: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.name ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.name && <span className="text-red-500 text-xs mt-1">{fieldErrors.name}</span>}
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('name_zh', activeTab)}</label>
                      <input type="text" value={editFormData.name_zh || ''} onChange={e => setEditFormData({...editFormData, name_zh: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.name_zh ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.name_zh && <span className="text-red-500 text-xs mt-1">{fieldErrors.name_zh}</span>}
                    </div>
                  </>
                )}

                {/* Specifics */}
                {activeTab === 'bands' && (
                  <>
                    <div className="col-span-2">
                      <GenrePicker value={String(editFormData.genre || '')} onChange={genre => setEditFormData({...editFormData, genre})} />
                      {fieldErrors.genre && <span className="text-red-500 text-xs mt-1">{fieldErrors.genre}</span>}
                    </div>
                    <form ref={linksForm} className="col-span-2 min-w-0 text-white" onSubmit={event => event.preventDefault()}>
                      <RecordEditSection id="import-band-links" title="乐队主页与链接">
                        <MusicLinksEditor isBand legacyOnly={!canManageLinks}
                          links={editFormData._links ?? submissionLinks(editFormData)}
                          onChange={links => setEditFormData({ ...editFormData, _links: links })} />
                        {fieldErrors.links && <p role="alert" className="text-xs text-orange-300">{fieldErrors.links}</p>}
                      </RecordEditSection>
                    </form>
                  </>
                )}

                {activeTab === 'venues' && (
                  <>
                    <div className="col-span-2">
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('address', activeTab)}</label>
                      <input type="text" value={editFormData.address || ''} onChange={e => setEditFormData({...editFormData, address: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.address ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.address && <span className="text-red-500 text-xs mt-1">{fieldErrors.address}</span>}
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('capacity', activeTab)}</label>
                      <input type="number" value={editFormData.capacity || ''} onChange={e => setEditFormData({...editFormData, capacity: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.capacity ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.capacity && <span className="text-red-500 text-xs mt-1">{fieldErrors.capacity}</span>}
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('ticket_url', activeTab)}</label>
                      <input type="text" value={editFormData.ticket_url || ''} onChange={e => setEditFormData({...editFormData, ticket_url: e.target.value})} className="w-full bg-black/50 border border-white/10 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-[#ff4e00]" />
                    </div>
                  </>
                )}

                {activeTab === 'rehearsal_rooms' && (
                  <>
                    <div className="col-span-2">
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('address', activeTab)}</label>
                      <input type="text" value={editFormData.address || ''} onChange={e => setEditFormData({...editFormData, address: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.address ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.address && <span className="text-red-500 text-xs mt-1">{fieldErrors.address}</span>}
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('equipment', activeTab)}</label>
                      <textarea value={editFormData.equipment || ''} onChange={e => setEditFormData({...editFormData, equipment: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.equipment ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none h-24 resize-none`} />
                      {fieldErrors.equipment && <span className="text-red-500 text-xs mt-1">{fieldErrors.equipment}</span>}
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('price_info', activeTab)}</label>
                      <input type="text" value={editFormData.price_info || ''} onChange={e => setEditFormData({...editFormData, price_info: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.price_info ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.price_info && <span className="text-red-500 text-xs mt-1">{fieldErrors.price_info}</span>}
                    </div>
                  </>
                )}

                {activeTab === 'spots' && (
                  <>
                    <div className="col-span-2">
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('type', activeTab)}</label>
                      <input type="text" value={editFormData.type || ''} onChange={e => setEditFormData({...editFormData, type: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.type ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.type && <span className="text-red-500 text-xs mt-1">{fieldErrors.type}</span>}
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('address', activeTab)}</label>
                      <input type="text" value={editFormData.address || ''} onChange={e => setEditFormData({...editFormData, address: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.address ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.address && <span className="text-red-500 text-xs mt-1">{fieldErrors.address}</span>}
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('business_hours', activeTab)}</label>
                      <input type="text" value={editFormData.business_hours || ''} onChange={e => setEditFormData({...editFormData, business_hours: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.business_hours ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none`} />
                      {fieldErrors.business_hours && <span className="text-red-500 text-xs mt-1">{fieldErrors.business_hours}</span>}
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('social_url', activeTab)}</label>
                      <input type="text" value={editFormData.social_url || ''} onChange={e => setEditFormData({...editFormData, social_url: e.target.value})} className="w-full bg-black/50 border border-white/10 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-[#ff4e00]" />
                    </div>
                  </>
                )}

                {/* Intro */}
                <div className="col-span-2">
                    {activeTab === 'events' && (editFormData.slug || fieldErrors.slug) && <label className="block text-xs text-gray-400 mb-2">
                      {getFieldLabel('slug')}
                      <input type="text" value={editFormData.slug || ''} onChange={e => setEditFormData({ ...editFormData, slug: e.target.value })}
                        className="mt-1 w-full rounded border border-white/10 bg-black/50 px-3 py-2 text-sm text-white" />
                      {fieldErrors.slug && <span className="text-red-300">{fieldErrors.slug}</span>}
                    </label>}
                    <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('intro', activeTab)}</label>
                  <textarea value={editFormData.intro || ''} onChange={e => setEditFormData({...editFormData, intro: e.target.value})} className={`w-full bg-black/50 border ${fieldErrors.intro ? 'border-red-500 focus:border-red-500' : 'border-white/10 focus:border-[#ff4e00]'} rounded px-3 py-2 text-sm text-white focus:outline-none h-24 resize-none`} />
                  {fieldErrors.intro && <span className="text-red-500 text-xs mt-1">{fieldErrors.intro}</span>}
                </div>

                {/* Contact Info */}
                {activeTab !== 'events' && (
                  <div className="col-span-2">
                    <label className="block text-xs text-gray-500 mb-1 uppercase">{getFieldLabel('contact_info', activeTab)}</label>
                    <div className="flex gap-2">
                      <select
                        value={contactType}
                        onChange={e => { setContactType(e.target.value as keyof typeof contactMethods); setContactEdited(true); }}
                        className="bg-black/50 border border-white/10 rounded px-3 py-2 text-sm text-white w-32 focus:outline-none focus:border-[#ff4e00]"
                      >
                        {Object.entries(contactMethods).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
                      </select>
                      <input
                        type="text"
                        placeholder={contactMethods[contactType].placeholder}
                        value={contactValue}
                        onChange={e => { setContactValue(e.target.value); setContactEdited(true); }}
                        className="flex-1 min-w-0 bg-black/50 border border-white/10 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-[#ff4e00]"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-white/10">
              <button disabled={uploading} onClick={() => setEditingRowIndex(null)} className="px-4 py-2 rounded text-sm font-medium text-gray-400 hover:text-white hover:bg-white/10">
                Cancel
              </button>
              <button 
                onClick={handleSaveEdit} 
                disabled={!isEditValid}
                className={`px-4 py-2 rounded text-sm font-medium text-white ${isEditValid ? 'bg-[#ff4e00] hover:bg-[#ff4e00]/90' : 'bg-gray-600 cursor-not-allowed opacity-50'}`}
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      <ImageAssetPicker
        isOpen={isImageAssetPickerOpen}
        token={token}
        onClose={() => setIsImageAssetPickerOpen(false)}
        onSelect={(url) => setEditFormData({ ...editFormData, image_url: url })}
      />
    </div>
  );
}
