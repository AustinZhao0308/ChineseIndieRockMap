import { useResource } from "../hooks/useResource";
import { RefreshCw } from "lucide-react";
const risks = {
  none: "无风险",
  low: "低风险",
  medium: "中风险",
  high: "高风险",
  error: "异常",
  running: "检测中",
};
type Usage = {
  enabled: boolean;
  units: number;
  text: number;
  image: number;
  limits: { text: number; image: number };
  budget: number;
  warning: boolean;
  records: {
    id: number;
    created: string;
    kind: string;
    subject: string;
    risk: keyof typeof risks;
    label: string;
    request: string;
  }[];
};
export default function SafetyPanel({ token }: { token: string }) {
  const {
    value: data,
    error,
    retry,
  } = useResource<Usage>("/api/moderation/usage", token);
  if (error) return <button onClick={retry}>{error} · 重试</button>;
  if (!data) return <p>正在加载用量…</p>;
  return (
    <div className="space-y-4 text-sm text-white">
      <div className="flex items-center gap-3">
        <h2 className="text-lg font-semibold">内容安全</h2>
        <span className="text-xs text-white/60">
          {data.enabled ? "已启用云端审核" : "未启用云端审核"}
        </span>
        <button
          className="ml-auto rounded-lg border border-white/10 p-2"
          aria-label="刷新用量"
          onClick={retry}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-3">
        {[
          [
            "本月预估费用",
            "¥" + (data.units / 10000).toFixed(4),
            "¥" + data.budget,
          ],
          ["今日文本", data.text, data.limits.text],
          ["今日图片", data.image, data.limits.image],
        ].map(([title, n, max], i) => (
          <div
            key={title}
            className={
              "rounded-xl border border-white/10 bg-[#181513] p-4 " +
              (!i ? "col-span-2 @2xl:col-span-1" : "")
            }
          >
            <div className="text-white/60">{title}</div>
            <strong className="mt-2 inline-block text-xl tabular-nums">
              {n}
            </strong>
            <span className="text-white/50"> / {max}</span>
          </div>
        ))}
      </div>
      {data.warning && (
        <p role="alert" className="text-orange-200">
          本月预估费用已达到 30 元。超出预算的审核将转人工处理。
        </p>
      )}
      <p className="text-xs leading-5 text-white/55">
        按北京时间统计，预估费用包含重试和超时请求，实际扣费以阿里云账单为准。
      </p>
      <section className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#181513]">
        <h3 className="p-4 font-semibold">最近检测</h3>
        {data.records.length === 0 && (
          <p className="p-8 text-center text-white/50">暂无检测记录</p>
        )}
        {data.records.map((row) => (
          <div key={row.id} className="flex flex-wrap items-center gap-3 p-4">
            <span className="text-xs tabular-nums text-white/50">
              {new Date(row.created.replace(" ", "T") + "Z").toLocaleString(
                "zh-CN",
                { timeZone: "Asia/Shanghai" },
              )}
            </span>
            <span>
              {row.subject.startsWith("avatar:")
                ? "用户头像 · #" + row.subject.slice(7)
                : row.subject + " · " + (row.kind === "text" ? "文本" : "图片")}
            </span>
            <span className="break-all text-xs text-white/60">{row.label}</span>
            <span
              className={
                "ml-auto " +
                (row.risk === "none" ? "text-white/70" : "text-orange-200")
              }
            >
              {row.subject.startsWith("avatar:") && row.risk === "none"
                ? "自动通过"
                : risks[row.risk]}
            </span>
          </div>
        ))}
      </section>
    </div>
  );
}
