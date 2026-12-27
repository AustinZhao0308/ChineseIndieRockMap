import { useState, type RefCallback, type ComponentPropsWithRef } from "react";
import { Ticket } from "lucide-react";
import { resolvePosterUrl } from "../lib/poster";

// Keep the original aspect ratio even when an upload is missing. The bundled
// legacy poster belongs to one specific show and is not a generic placeholder.
export default function EventPoster({ src, alt, className, observeImage, ...props }: ComponentPropsWithRef<"img"> & {
  observeImage?: RefCallback<HTMLImageElement>;
}) {
  const [failed, setFailed] = useState<string>();
  if (!src?.trim() || src === failed) {
    return <div className={className} role="img" aria-label={alt}>
      <div className="flex h-full flex-col items-center justify-center gap-3 rounded-[inherit] bg-stone-800 text-sm text-white/70">
        <Ticket size={30} />
        {src?.trim() ? "海报加载失败" : "暂无海报"}
      </div>
    </div>;
  }
  const url = resolvePosterUrl(src);
  const source = observeImage ? { ref: observeImage, "data-photo": url } : { src: url };
  return <img key={url} {...props} {...source} className={className} alt={alt} onError={() => setFailed(src)} />;
}
