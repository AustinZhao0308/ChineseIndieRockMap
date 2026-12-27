import { Mic2, DollarSign } from "lucide-react";
import { AnimatePresence } from "motion/react";
import type { RehearsalRoom } from "../data";
import MapDetails from "./MapDetails";

interface RehearsalRoomModalProps {
  room: RehearsalRoom | null;
  onClose: () => void;
}

export default function RehearsalRoomModal({ room, onClose }: RehearsalRoomModalProps) {
  return (
    <AnimatePresence>
      {room && (
        <MapDetails
          key={room.dbId ?? room.id}
          item={room}
          onClose={onClose}
          title="排练房介绍"
          contactHint="仅供排练预定及合作"
          badge={
            <span className="inline-block max-w-full mr-1 px-3 py-1 bg-purple-500/20 text-purple-400 border border-purple-500/30 rounded-full text-xs font-medium uppercase tracking-widest mb-3">
              <DollarSign size={12} className="inline mr-1 mb-0.5" />
              {room.priceInfo}
            </span>
          }
        >
          <div>
            <h3 className="text-sm text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
              <Mic2 size={16} />
              设备信息
            </h3>
            <div className="bg-white/5 rounded-xl p-4 border border-white/10">
              <p className="text-sm text-gray-300 whitespace-pre-wrap leading-relaxed">
                {room.equipment}
              </p>
            </div>
          </div>
        </MapDetails>
      )}
    </AnimatePresence>
  );
}
