import { Users } from "lucide-react";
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
          )} />
      )}
    </AnimatePresence>
  );
}
