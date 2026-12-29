export const inputClass = "bg-black/50 border border-white/10 rounded-lg px-3 py-2.5 text-sm w-full text-white placeholder:text-gray-600 focus:outline-none focus:border-[#ff4e00]";

export function RecordEditSection({ id, title, children }: { id: string; title?: string; children: React.ReactNode }) {
  if (!title) return <>{children}</>;
  return <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24 rounded-xl border border-white/10 bg-[#181513]">
    <h3 id={`${id}-title`} className="border-b border-white/[0.08] px-4 py-3 text-sm font-semibold sm:px-5">{title}</h3>
    <div className="space-y-4 p-4 sm:p-5">{children}</div>
  </section>;
}
