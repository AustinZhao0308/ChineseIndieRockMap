import { useEffect, useState } from "react";
type Day = { day: string } & Record<string, any>;
type Report = { days: Day[]; today: number; month: number };
export default function AdminMetrics({
  token,
  sms,
}: {
  token: string;
  sms: boolean;
}) {
  const [source, choose] = useState("all");
  const [range, setRange] = useState(7);
  const [report, set] = useState<Report>();
  const [err, error] = useState(false);
  const [metric, pick] = useState(0);
  const [rev, reload] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    set(undefined);
    error(false);
    fetch("/api/admin/metrics?source=" + source, {
      headers: { Authorization: "Bearer " + token },
      signal: c.signal,
    })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((d) => {
        if (!c.signal.aborted) set(d);
      })
      .catch(() => {
        if (!c.signal.aborted) error(true);
      });
    return () => c.abort();
  }, [token, source, rev]);
  const labels = sms
    ? [
        "发送受理",
        "登录成功",
        "新绑定",
        "限流拦截",
        "新注册",
        "发送失败",
        "核验未通过",
        "人机验证次数",
        "人机验证通过",
        "人机验证未通过",
        "人机验证限流",
      ]
    : ["登录活跃用户", "游客设备", "浏览量", "游客浏览占比", "文章阅读次数"];
  const values = (d: Day) =>
    sms
      ? [
          d.sent,
          d.login,
          d.bound,
          d.blocked,
          d.registered,
          d.failed,
          d.invalid,
          d.puzzleIssued,
          d.puzzlePassed,
          d.puzzleFailed,
          d.puzzleLimited,
        ].map((x) => x || 0)
      : [
          d.users || 0,
          d.guests || 0,
          d.pv || 0,
          d.pv ? Math.round((d.guestViews / d.pv) * 1000) / 10 : 0,
          d.reads || 0,
        ];
  const display = (x: number, i: number) =>
    !sms && i === 3 ? x + "%" : x.toLocaleString();
  const days = report?.days.slice(0, range) || [],
    peak = Math.max(1, ...days.map((d) => values(d)[metric]));
  const cost =
    (report?.month || 0) * ((report?.month || 0) > 1000 ? 0.056 : 0.06);
  return (
    <div className="space-y-5 text-white">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-xl font-bold">
          {sms ? "短信与认证" : "访问概览"}
        </h2>
        <div className="flex rounded-xl bg-white/5 p-1">
          {["全部", "iOS App", "网页"].map((l, i) => {
            const key = ["all", "ios", "web"][i];
            return (
              <button
                key={key}
                aria-pressed={key === source}
                onClick={() => choose(key)}
                className="rounded-lg px-3 py-2 text-sm text-white/60 aria-pressed:bg-orange-400/15 aria-pressed:text-orange-200"
              >
                {l}
              </button>
            );
          })}
        </div>
        <button onClick={() => reload(rev + 1)}>刷新</button>
      </div>
      {err ? (
        <p role="alert">读取失败，请刷新重试。</p>
      ) : !report ? (
        <p>正在加载…</p>
      ) : (
        <>
          <p className="text-xs text-white/55">
            今日 · {days[0].day} · 北京时间
          </p>
          <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
            {labels.map((l, i) => (
              <button
                key={l}
                onClick={() => pick(i)}
                aria-pressed={metric === i}
                className="rounded-xl border border-white/10 bg-white/5 p-4 text-left aria-pressed:border-orange-400"
              >
                <span className="text-sm text-white/65">{l}</span>
                <strong className="block text-2xl">
                  {display(values(days[0])[i], i)}
                </strong>
                <span className="text-xs text-white/50">
                  昨日 {display(values(days[1])[i], i)}
                </span>
              </button>
            ))}
          </div>
          {sms && (
            <p className="rounded-xl bg-orange-400/10 p-4 text-orange-200">
              全站今日受理 {report.today} 条 · 本月 {report.month} 条 · 预估 ¥
              {cost.toFixed(2)} {cost >= 50 ? " · 已达到 50 元预警线" : ""}
              <br />
              每日最多请求 100 条，同一 IP 10 条，同一手机号 5
              条。受理量不等于送达量，实际费用以阿里云账单为准。
            </p>
          )}
          <section className="rounded-xl border border-white/10 p-4">
            <div className="flex justify-between">
              {labels[metric]}趋势
              <select
                className="bg-stone-900"
                aria-label="统计周期"
                value={range}
                onChange={(e) => setRange(+e.target.value)}
              >
                <option value="7">近 7 天</option>
                <option value="30">近 30 天</option>
              </select>
            </div>
            <div className="mt-6 flex h-36 items-end justify-around gap-1 border-b border-white/15">
              {[...days].reverse().map((d) => (
                <div
                  key={d.day}
                  className="flex h-full max-w-10 flex-1 flex-col justify-end text-center text-xs"
                  title={d.day + " " + display(values(d)[metric], metric)}
                >
                  {range === 7 && display(values(d)[metric], metric)}
                  <div
                    className="rounded-t bg-orange-400/80"
                    style={{ height: (values(d)[metric] / peak) * 80 + "%" }}
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-between text-xs text-white/50">
              <span>{days[range - 1].day}</span>今日
            </div>
          </section>
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-right text-sm">
              <thead>
                <tr>
                  <th>日期</th>
                  {labels.map((x) => (
                    <th className="pl-4" key={x}>
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr className="border-b border-white/10" key={d.day}>
                    <td className="py-3">{d.day}</td>
                    {values(d).map((x, i) => (
                      <td key={i}>{display(x, i)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-white/50">
            {sms
              ? "新注册计入登录成功。数据仅含本服务发起的短信。"
              : "文章阅读按进入详情计。浏览量包含网页公开页面，或 App 启动、登录、切换主栏目及阅读。登录用户按账号跨端去重，游客按设备统计，登录前后分开计算。游客占比按浏览量计算。"}{" "}
            未采集的日期显示为 0。
          </p>
        </>
      )}
    </div>
  );
}
