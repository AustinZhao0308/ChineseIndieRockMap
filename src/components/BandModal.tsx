import React, { useState } from "react";
import { X, Disc, Headphones, Music, BookHeart, Mail, MessageCircle, Copy, CheckCircle2, Beer } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Band } from "../data";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { useLocation } from "react-router-dom";
import { BandWorks } from "../pages/MusicPages";

interface BandModalProps {
  band: Band | null;
  onClose: () => void;
  onBandUpdated?: (bandId: string, updates: Partial<Band>) => void;
  onRequireSignIn?: (band: Band) => void;
}

const BandModal: React.FC<BandModalProps> = ({ band, onClose, onBandUpdated, onRequireSignIn }) => {
  const { search } = useLocation();
  const isEmbedded = new URLSearchParams(search).get("embed") === "ios";
  const [showContact, setShowContact] = useState(false);
  const [copied, setCopied] = useState(false);
  const [cheerCount, setCheerCount] = useState(0);
  const [hasCheered, setHasCheered] = useState(false);
  const [isCheering, setIsCheering] = useState(false);
  useBodyScrollLock(!!band);

  // Reset showContact when band changes
  React.useEffect(() => {
    setShowContact(false);
    setCopied(false);
    setCheerCount(band?.cheerCount || 0);
    setHasCheered(Boolean(band?.viewerHasCheered));
  }, [band]);

  const handleCheer = async () => {
    if (!band?.dbId) return;
    const token = localStorage.getItem('catbeerUserToken');
    if (!token) {
      onRequireSignIn?.(band);
      return;
    }

    setIsCheering(true);
    try {
      const response = await fetch(`/api/bands/${band.dbId}/cheers`, {
        method: hasCheered ? 'DELETE' : 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 401) {
          localStorage.removeItem('catbeerUserToken');
          onRequireSignIn?.(band);
          return;
        }
        throw new Error(data.error || '干杯失败');
      }
      setHasCheered(Boolean(data.cheered));
      setCheerCount(Number(data.cheerCount || 0));
      onBandUpdated?.(band.id, { viewerHasCheered: Boolean(data.cheered), cheerCount: Number(data.cheerCount || 0) });
    } catch (error) {
      console.error(error);
    } finally {
      setIsCheering(false);
    }
  };

  const handleCopy = async (e: React.MouseEvent, text: string) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      // Fallback for iframe/non-secure context
      const textArea = document.createElement("textarea");
      textArea.value = text;
      textArea.style.position = "fixed";
      textArea.style.left = "-9999px";
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch (error) {
        console.error('Copy failed', error);
      }
      textArea.remove();
    }
  };

  const getContactDetails = (info: string) => {
    if (info.startsWith('wechat:')) {
      return { type: '微信', value: info.substring(7), icon: <MessageCircle size={20} /> };
    } else if (info.startsWith('email:')) {
      return { type: '邮箱', value: info.substring(6), icon: <Mail size={20} /> };
    }
    if (info.startsWith('phone:')) return { type: '电话', value: info.substring(6), icon: <MessageCircle size={20} /> };
    if (info.startsWith('other:')) return { type: '其他', value: info.substring(6), icon: <MessageCircle size={20} /> };
    const isEmail = info.includes('@');
    return { type: isEmail ? '邮箱' : '微信', value: info, icon: isEmail ? <Mail size={20} /> : <MessageCircle size={20} /> };
  };

  if (!band) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      >
        <motion.div
          initial={{ scale: 0.95, y: 20, opacity: 0 }}
          animate={{ scale: 1, y: 0, opacity: 1 }}
          exit={{ scale: 0.95, y: 20, opacity: 0 }}
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
          className="relative w-full max-w-3xl max-h-[90vh] flex flex-col bg-[#151619] rounded-2xl overflow-hidden shadow-2xl border border-white/10"
        >
          <button
            onClick={onClose}
            className="absolute top-4 right-4 p-2 rounded-full bg-black/50 hover:bg-[#ff4e00] transition-colors text-white backdrop-blur-md z-50"
          >
            <X size={24} />
          </button>

          <div className="overflow-y-auto overscroll-contain flex-1 custom-scrollbar">
            {/* Header Image Area */}
            <div className="relative h-64 md:h-80 w-full shrink-0 overflow-hidden">
              <img
                src={band.imageUrl || `https://picsum.photos/seed/${band.id}/800/400?grayscale`}
                alt={band.name_zh}
                className="w-full h-full object-cover opacity-60"
                referrerPolicy="no-referrer"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#151619] via-[#151619]/50 to-transparent" />

              <div className="absolute bottom-6 left-6 right-6">
                <div className="flex items-end justify-between">
                  <div>
                    <span className="inline-block px-3 py-1 bg-[#ff4e00]/20 text-[#ff4e00] border border-[#ff4e00]/30 rounded-full text-xs font-medium uppercase tracking-widest mb-3">
                      {band.genre}
                    </span>
                    <span className="inline-block px-3 py-1 bg-white/10 text-gray-300 border border-white/20 rounded-full text-xs font-medium tracking-widest mb-3 ml-2">
                      {band.city_zh}
                    </span>
                    {band.label && (
                      <a href={`/labels/${band.label.username}`} className="inline-block px-3 py-1 bg-blue-500/15 text-blue-200 border border-blue-300/20 rounded-full text-xs font-medium tracking-widest mb-3 ml-2 hover:bg-blue-500/25 transition-colors">
                        厂牌 {band.label.display_name}
                      </a>
                    )}
                    <h2 className="text-4xl md:text-5xl font-serif text-white tracking-tight mb-1">
                      {band.name_zh}
                    </h2>
                    <p className="text-lg text-gray-300 font-mono tracking-wider">
                      {band.name}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCheer}
                    disabled={isCheering}
                    className={`mb-1 inline-flex h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors disabled:opacity-60 ${
                      hasCheered
                        ? 'border-[#ffb400]/60 bg-[#ffb400] text-black'
                        : 'border-white/25 bg-black/35 text-white hover:border-[#ffb400]/70 hover:text-[#ffd470]'
                    }`}
                    aria-label={hasCheered ? `取消为${band.name_zh}干杯` : `为${band.name_zh}干杯`}
                  >
                    <Beer size={17} fill={hasCheered ? 'currentColor' : 'none'} />
                    <span>{cheerCount}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Content Area */}
            <div className="p-6 md:p-8">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              <div className="md:col-span-2 space-y-6">
                <div>
                  <h3 className="text-sm text-gray-500 uppercase tracking-widest mb-3 flex items-center gap-2">
                    <Disc size={16} />
                    乐队介绍
                  </h3>
                  <p className="text-gray-300 leading-relaxed text-lg font-serif whitespace-pre-wrap">
                    {band.intro}
                  </p>
                </div>
                
                {!isEmbedded && band.dbId != null && <BandWorks key={band.dbId} bandId={band.dbId} />}
                {band.contactInfo && (() => {
                  const contact = getContactDetails(band.contactInfo);
                  return (
                  <div className="pt-6 border-t border-white/10">
                    <h3 className="text-sm text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                      {contact.icon}
                      联系方式
                    </h3>
                    <div 
                      onClick={() => !showContact && setShowContact(true)}
                      className={`bg-white/5 rounded-xl p-4 border border-white/10 flex items-center justify-between gap-3 transition-colors ${!showContact ? 'cursor-pointer hover:bg-white/10' : ''}`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="bg-[#ff4e00]/20 p-2 rounded-lg text-[#ff4e00] shrink-0">
                          {contact.icon}
                        </div>
                        <div>
                          <p className="text-white font-medium mb-1 flex items-center gap-2">
                            {showContact ? (
                              <>
                                <span className="text-gray-400 text-sm">{contact.type}:</span>
                                {contact.value}
                              </>
                            ) : (
                              `点击查看联系方式 (${contact.type})`
                            )}
                          </p>
                          <p className="text-sm text-gray-400">
                            {showContact ? '请说明来意' : '仅供演出邀约及商务合作'}
                          </p>
                        </div>
                      </div>
                      {showContact && (
                        <button
                          onClick={(e) => handleCopy(e, contact.value)}
                          className="p-2 bg-white/5 hover:bg-white/10 rounded-lg text-gray-300 transition-colors flex items-center gap-2 text-sm"
                        >
                          {copied ? <CheckCircle2 size={16} className="text-green-500" /> : <Copy size={16} />}
                          {copied ? '已复制' : '复制'}
                        </button>
                      )}
                    </div>
                  </div>
                )})()}
              </div>
              
              <div className="space-y-6 border-t md:border-t-0 md:border-l border-white/10 pt-6 md:pt-0 md:pl-8">
                <div>
                  <h3 className="text-sm text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <Headphones size={16} />
                    作品与动态
                  </h3>
                  
                  <div className="flex flex-col gap-4">
                    {/* NetEase Cloud Music Link */}
                    {band.neteaseUrl && (
                      <a 
                        href={band.neteaseUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group flex items-center gap-4 bg-[#C20C0C]/10 hover:bg-[#C20C0C]/20 rounded-xl p-4 border border-[#C20C0C]/30 transition-all duration-300"
                      >
                        <div className="w-12 h-12 rounded-full bg-[#C20C0C] flex items-center justify-center text-white shadow-[0_0_15px_rgba(194,12,12,0.4)] group-hover:scale-110 transition-transform duration-300 shrink-0">
                          <Music size={20} />
                        </div>
                        <div className="flex flex-col">
                          <span className="text-white font-medium text-sm mb-0.5">网易云音乐</span>
                          <span className="text-xs text-gray-400 group-hover:text-gray-300 transition-colors">
                            主页试听
                          </span>
                        </div>
                      </a>
                    )}

                    {/* Xiaohongshu Link */}
                    {band.xiaohongshuUrl && (
                      <a 
                        href={band.xiaohongshuUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group flex items-center gap-4 bg-[#ff2442]/10 hover:bg-[#ff2442]/20 rounded-xl p-4 border border-[#ff2442]/30 transition-all duration-300"
                      >
                        <div className="w-12 h-12 rounded-full bg-[#ff2442] flex items-center justify-center text-white shadow-[0_0_15px_rgba(255,36,66,0.4)] group-hover:scale-110 transition-transform duration-300 shrink-0">
                          <BookHeart size={20} />
                        </div>
                        <div className="flex flex-col">
                          <span className="text-white font-medium text-sm mb-0.5">小红书</span>
                          <span className="text-xs text-gray-400 group-hover:text-gray-300 transition-colors">
                            查看动态
                          </span>
                        </div>
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};

export default BandModal;
