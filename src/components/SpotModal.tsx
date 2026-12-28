import { Coffee, Clock, Link as LinkIcon } from "lucide-react";
import { AnimatePresence } from "motion/react";
import type { Spot } from "../data";
import MapDetails from "./MapDetails";

interface SpotModalProps {
  spot: Spot | null;
  onClose: () => void;
}

export default function SpotModal({ spot, onClose }: SpotModalProps) {
  return (
    <AnimatePresence>
      {spot && (
        <MapDetails
          key={spot.dbId ?? spot.id}
          item={spot}
          onClose={onClose}
          title="角落介绍"
          contactHint="仅供预定及合作"
          badge={
            <span className="inline-block max-w-full mr-1 px-3 py-1 bg-yellow-500/20 text-yellow-400 border border-yellow-500/30 rounded-full text-xs font-medium uppercase tracking-widest mb-3">
              <Coffee size={12} className="inline mr-1 mb-0.5" />
              {spot.type}
            </span>
          }
        >
          <div>
            <h3 className="text-sm text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
              <Clock size={16} />
              营业时间
            </h3>
            <div className="bg-white/5 rounded-xl p-4 border border-white/10">
              <p className="text-sm text-gray-300 whitespace-pre-wrap leading-relaxed">
                {spot.businessHours}
              </p>
            </div>
          </div>

          {spot.socialUrl && (
            <div>
              <h3 className="text-sm text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                <LinkIcon size={16} />
                社交主页
              </h3>
              <a
                href={spot.socialUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center gap-4 bg-[#ff4e00]/10 hover:bg-[#ff4e00]/20 rounded-xl p-4 border border-[#ff4e00]/30 transition-colors duration-300"
              >
                <div className="w-12 h-12 rounded-full bg-[#ff4e00] flex items-center justify-center text-white shadow-[0_0_15px_rgba(255,78,0,0.4)] group-hover:scale-110 transition-transform duration-300 shrink-0">
                  <LinkIcon size={20} />
                </div>
                <div className="flex flex-col">
                  <span className="text-white font-medium text-sm mb-0.5">访问主页</span>
                  <span className="text-xs text-gray-400 group-hover:text-gray-300 transition-colors">
                    查看更多动态
                  </span>
                </div>
              </a>
            </div>
          )}
        </MapDetails>
      )}
    </AnimatePresence>
  );
}
