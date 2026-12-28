import { Calendar, Users, Ticket } from "lucide-react";
import { AnimatePresence } from "motion/react";
import type { Venue } from "../data";
import MapDetails from "./MapDetails";

interface VenueModalProps {
  venue: Venue | null;
  onClose: () => void;
}

export default function VenueModal({ venue, onClose }: VenueModalProps) {
  return (
    <AnimatePresence>
      {venue && (
        <MapDetails
          key={venue.dbId ?? venue.id}
          item={venue}
          onClose={onClose}
          title="场地介绍"
          contactHint="仅供演出预定及场地合作"
          badge={venue.capacity > 0 && (
            <span className="inline-block max-w-full mr-1 px-3 py-1 bg-[#ff4e00]/20 text-[#ff4e00] border border-[#ff4e00]/30 rounded-full text-xs font-medium uppercase tracking-widest mb-3">
              <Users size={12} className="inline mr-1 mb-0.5" />
              容纳 {venue.capacity} 人
            </span>
          )}
        >
          <div>
            <h3 className="text-sm text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
              <Calendar size={16} />
              近期演出
            </h3>

            {venue.ticketUrl ? (
              <a
                href={venue.ticketUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center gap-4 bg-[#ff4e00]/10 hover:bg-[#ff4e00]/20 rounded-xl p-4 border border-[#ff4e00]/30 transition-colors duration-300"
              >
                <div className="w-12 h-12 rounded-full bg-[#ff4e00] flex items-center justify-center text-white shadow-[0_0_15px_rgba(255,78,0,0.4)] group-hover:scale-110 transition-transform duration-300 shrink-0">
                  <Ticket size={20} />
                </div>
                <div className="flex flex-col">
                  <span className="text-white font-medium text-sm mb-0.5">购票链接</span>
                  <span className="text-xs text-gray-400 group-hover:text-gray-300 transition-colors">
                    查看近期演出及购票
                  </span>
                </div>
              </a>
            ) : (
              <div className="bg-white/5 rounded-xl p-4 border border-white/10 text-center">
                <p className="text-sm text-gray-400">暂无购票链接</p>
              </div>
            )}
          </div>
        </MapDetails>
      )}
    </AnimatePresence>
  );
}
