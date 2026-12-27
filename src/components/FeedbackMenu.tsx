import { copyText } from '../lib/copyText';
import { useState, useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, MessageCircle, Bug, Github, X, CheckCircle2, Copy, HelpCircle } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';

export default function FeedbackMenu({ showSubmissionLink = true }: { showSubmissionLink?: boolean }) {
  const reduceMotion = useReducedMotion();
  const [isOpen, setIsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Close menu when clicking outside
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        buttonRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', handleClickOutside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
      document.removeEventListener('keydown', escape);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopyWechat = async () => setCopied(await copyText("catbeer_music"));

  return (
    <div className="pointer-events-auto relative shrink-0" ref={menuRef}>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            transition={{ duration: reduceMotion ? 0 : 0.16 }}
            className={`absolute ${showSubmissionLink ? "max-md:top-12 md:bottom-16" : "bottom-14"} right-0 w-64 md:w-72 max-h-[52dvh] overflow-y-auto overscroll-contain bg-[#151619] border border-white/10 rounded-2xl shadow-2xl`}
          >
            <div className="p-2 space-y-1">
              {showSubmissionLink && [
                { to: "/submit", label: "地图报名", detail: "提交尚未收录的资料" },
                { to: "/corrections", label: "地图勘误", detail: "修改已有地图资料" },
              ].map(item => (
                <Link key={item.to} to={item.to} className="flex items-center gap-3 rounded-xl p-3 text-left transition-colors hover:bg-white/5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#ff4e00]/10 text-[#ff4e00]">
                    <MapPin size={20} />
                  </span>
                  <span>
                    <span className="block text-sm font-medium text-white">{item.label}</span>
                    <span className="mt-0.5 block text-xs text-gray-400">{item.detail}</span>
                  </span>
                </Link>
              ))}
              <button
                onClick={handleCopyWechat}
                className="w-full flex items-center justify-between p-3 hover:bg-white/5 rounded-xl transition-colors text-left group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-[#07C160]/10 flex items-center justify-center text-[#07C160] shrink-0">
                    <MessageCircle size={20} />
                  </div>
                  <div>
                    <div className="text-sm font-medium text-white">联系猫啤</div>
                    <div className="text-xs text-gray-400 mt-0.5">微信: catbeer_music</div>
                  </div>
                </div>
                {copied ? (
                  <CheckCircle2 size={18} className="text-green-500 shrink-0" />
                ) : (
                  <Copy size={18} className="text-gray-500 group-hover:text-white transition-colors shrink-0" />
                )}
              </button>

              <a
                href="https://github.com/AustinZhao0308/ChineseIndieRockMap/issues"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center gap-3 p-3 hover:bg-white/5 rounded-xl transition-colors text-left"
              >
                <div className="w-10 h-10 rounded-full bg-[#ff4e00]/10 flex items-center justify-center text-[#ff4e00] shrink-0">
                  <Bug size={20} />
                </div>
                <div>
                  <div className="text-sm font-medium text-white">需求 / Bug 反馈</div>
                  <div className="text-xs text-gray-400 mt-0.5">前往 GitHub 提交 Issue</div>
                </div>
              </a>

              <a
                href="https://github.com/AustinZhao0308/ChineseIndieRockMap"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center gap-3 p-3 hover:bg-white/5 rounded-xl transition-colors text-left"
              >
                <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-white shrink-0">
                  <Github size={20} />
                </div>
                <div>
                  <div className="text-sm font-medium text-white">开源 / 共建</div>
                  <div className="text-xs text-gray-400 mt-0.5">查看源码，欢迎 PR</div>
                </div>
              </a>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <button
        ref={buttonRef}
        type="button"
        aria-label={showSubmissionLink ? "地图反馈与提交" : "地图反馈"}
        aria-expanded={isOpen}
        onClick={() => setIsOpen(open => !open)}
        className={`w-10 h-10 md:w-12 md:h-12 rounded-full flex items-center justify-center transition-colors
          ${isOpen 
            ? 'bg-[#ff4e00] text-white shadow-[0_0_15px_rgba(255,78,0,0.3)]' 
            : 'bg-[#151619]/90 backdrop-blur-xl border border-white/10 text-gray-400 hover:text-white hover:border-white/30 shadow-[0_10px_40px_rgba(0,0,0,0.5)]'
          }
        `}
      >
        {isOpen ? <X size={20} className="md:w-6 md:h-6" /> : <HelpCircle size={20} className="md:w-6 md:h-6" />}
      </button>
    </div>
  );
}
