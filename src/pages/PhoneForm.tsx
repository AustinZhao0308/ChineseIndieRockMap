import { useState, useEffect, useRef } from "react";
import { changeSession, useSession } from "../hooks/useSession";
type Soundcheck = { puzzleId: string; guide?: string; cues?: string[]; pads: string[] };

function AudioCheck({
  puzzle, taps, busy, choose,
}: {
  puzzle: Soundcheck;
  taps: string;
  busy: boolean;
  choose: (index: number) => void;
}) {
  const player = useRef<HTMLAudioElement | null>(null);
  const cue = useRef<HTMLButtonElement | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => () => player.current?.pause(), []);
  function play(clip: string) {
    player.current?.pause();
    const audio = new Audio("data:audio/wav;base64," + clip);
    player.current = audio;
    setError(false);
    void audio.play().catch(() => {
      if (player.current === audio) setError(true);
    });
  }
  const step = Math.min(3, taps.length);
  useEffect(() => { cue.current?.focus(); }, [step]);
  return (
    <div className="text-sm">
      <p id="audio-challenge-guide" className="mt-3 text-white/75">
        先听目标声音，再逐个试听，选出相同的一项。共四次，选完发送短信。
      </p>
      <button type="button" disabled={busy} ref={cue} aria-describedby="audio-challenge-guide"
        className="min-h-11 my-3 w-full bg-orange-400/15 text-orange-200 rounded-xl"
        onClick={() => play(puzzle.cues![step])}>
        播放第 {step + 1} 个目标声音
      </button>
      {error && <p role="alert">播放失败，请检查设备音量或改用图形验证。</p>}
      <div className="grid grid-cols-2 gap-2">
        {puzzle.pads.map((pad, index) => {
          const pos = taps.indexOf(String(index));
          return (
            <div key={index} className="flex rounded-lg border border-white/15">
              <button type="button" disabled={busy} className="min-h-11 flex-1"
                aria-label={'试听声音 ' + (index + 1)} onClick={() => play(pad)}>
                试听 {index + 1}
              </button>
              <button type="button" disabled={busy || pos >= 0} onClick={() => choose(index)}
                className="min-h-11 min-w-11 text-orange-300 border-l border-white/15 disabled:text-white/50"
                aria-label={(pos >= 0 ? "已选声音 " : "选择声音 ") + (index + 1)}>
                {pos >= 0 ? '第' + (pos + 1) + '项' : '选择'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
export default function PhoneForm({
  binding,
  done,
}: {
  binding: boolean;
  done: () => void;
}) {
  const { appToken, retry } = useSession();
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [id, setId] = useState("");
  const [puzzle, setPuzzle] = useState<Soundcheck | null>(null);
  const [taps, setTaps] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [left, setLeft] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const valid = /^1[3-9]\d{9}$/.test(phone);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!left) return;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  async function request(verify: boolean, answer = "", audio = !!puzzle?.cues) {
    if (
      !valid ||
      pending.current ||
      (!verify && left) ||
      (verify && (!id || code.length !== 6))
    )
      return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    const timeout = setTimeout(() => controller.abort(), 18000);
    try {
      const result = await fetch(
        "/api/auth/phone/" +
          (binding ? "bind/" : "") +
          (verify ? "verify" : answer ? "send" : "puzzle"),
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            ...(binding ? { Authorization: "Bearer " + appToken } : {}),
          },
          body: JSON.stringify({
            phone,
            ...(verify
              ? { id, code }
              : answer
                ? { puzzleId: puzzle?.puzzleId, answer }
                : audio ? { mode: "audio" } : {}),
            source: "web",
          }),
        },
      );
      const data = await result.json();
      if (controller.signal.aborted) return;
      if (
        appToken !== localStorage.getItem("catbeerUserToken") ||
        (!appToken && localStorage.getItem("adminToken"))
      )
        return setError("账号已切换，请刷新页面。");
      if (!verify) {
        setTaps("");
        setPuzzle(result.ok && !answer ? data : null);
      }
      if (!result.ok)
        return setError(
          result.status === 401
            ? "请重新登录后绑定。"
            : data.error || "请求失败，请重试。",
        );
      if (!verify) {
        if (!answer) return;
        setId(data.id);
        setCode("");
        setLeft(60);
        return;
      }
      if (binding) retry();
      else if (data.token) changeSession("catbeerUserToken", data.token);
      else throw Error();
      done();
    } catch {
      setPuzzle(null);
      setTaps("");
      setError("请求失败，请检查网络后重试。");
    } finally {
      clearTimeout(timeout);
      pending.current = null;
      setBusy(false);
    }
  }
  return (
    <form
      className="mt-6 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!puzzle) void request(!!id);
      }}
    >
      <label className="block text-sm">
        中国大陆手机号
        <div className="flex items-center gap-3 mt-2 border border-white/15 rounded-lg px-3 focus-within:border-orange-400">
          <span>+86</span>
          <input
            className="h-12 min-w-0 flex-1 text-base outline-none"
            type="tel"
            autoComplete="tel-national"
            inputMode="numeric"
            placeholder="11 位手机号"
            disabled={busy}
            value={phone}
            onChange={(e) => {
              setPhone(
                e.target.value
                  .replace(/^\+86/, "")
                  .replace(/\D/g, "")
                  .slice(0, 11),
              );
              setCode("");
              setPuzzle(null);
              setTaps("");
              setId("");
              setError("");
            }}
          />
        </div>
      </label>
      {puzzle ? (
        <section
          aria-label="人机验证"
          className="rounded-2xl border border-white/10 bg-[#191715] p-4"
        >
          <div className="flex justify-between items-center text-sm">
            <strong>人机验证</strong>
            <button type="button" disabled={busy} onClick={() => request(false, "", !puzzle.cues)}
              className="min-h-11 text-orange-300">
              {puzzle.cues ? "改用图形" : "改用声音"}
            </button>
            <button
              disabled={busy}
              type="button"
              className="text-orange-300"
              onClick={() => request(false)}
            >
              换一组
            </button>
          </div>
          {puzzle.cues ? (
            <AudioCheck key={puzzle.puzzleId} puzzle={puzzle} taps={taps} busy={busy} choose={(index) => {
              if (busy || taps.length >= 4 || taps.includes(String(index))) return;
              const next = taps + index;
              setTaps(next);
              if (next.length === 4) void request(false, next);
            }} />
          ) : <>
          <p className="mt-1 text-xs text-white/65">
            从左到右，依次点下对应图标，点完发送短信
          </p>
          <div className="relative mx-auto my-4 w-44">
            <img
              className="w-full"
              src={"data:image/png;base64," + puzzle.guide}
              alt="按图示顺序点击四个打击垫"
            />
            <div className="grid grid-cols-4 gap-2 mt-1">
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={
                    "h-0.5 rounded transition-colors " +
                    (i < taps.length ? "bg-orange-400" : "bg-white/15")
                  }
                />
              ))}
            </div>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {puzzle.pads.map((pad, i) => {
              const pos = taps.indexOf(String(i));
              return (
                <button
                  type="button"
                  key={i}
                  disabled={busy}
                  aria-label={`打击垫 ${i + 1}`}
                  aria-pressed={pos >= 0}
                  className={
                    "relative grid place-items-center min-h-11 aspect-square rounded-xl border active:scale-95 motion-safe:transition duration-100 " +
                    (pos >= 0
                      ? "bg-orange-400/20 border-orange-400"
                      : "bg-white/5 border-white/10 hover:bg-white/10")
                  }
                  onClick={() => {
                    const next = pos >= 0 ? taps.slice(0, pos) : taps + i;
                    setTaps(next);
                    if (next.length === 4) void request(false, next);
                  }}
                >
                  <img
                    className="w-9 pointer-events-none"
                    draggable={false}
                    alt=""
                    src={"data:image/png;base64," + pad}
                  />
                  {pos >= 0 && (
                    <span className="absolute -top-1 -right-1 grid place-items-center text-xs font-bold bg-orange-300 text-black w-5 h-5 rounded-full">
                      {pos + 1}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          </>}
          <div className="flex justify-between mt-4 text-xs text-white/60">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setPuzzle(null);
                setTaps("");
              }}
            >
              取消
            </button>
            <span aria-live="polite">
              {busy ? "处理中…" : taps.length + " / 4" + (puzzle.cues ? " 已选择" : "")}
            </span>
            <button
              type="button"
              disabled={busy || !taps}
              className="disabled:opacity-40"
              onClick={() => setTaps(taps.slice(0, -1))}
            >
              撤销
            </button>
          </div>
        </section>
      ) : (
        <>
          <div className="flex gap-2 items-center border border-white/15 rounded-lg px-3 focus-within:border-orange-400">
            <input
              className="h-12 min-w-0 flex-1 outline-none"
              aria-label="短信验证码"
              autoComplete="one-time-code"
              inputMode="numeric"
              placeholder="6 位验证码"
              disabled={!id || busy}
              value={code}
              onChange={(e) =>
                setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
            />
            <button
              type="button"
              className="text-sm text-orange-300 disabled:text-white/40"
              disabled={!valid || busy || left > 0}
              onClick={() => request(false)}
            >
              {left ? left + " 秒后重发" : id ? "重新发送" : "获取验证码"}
            </button>
          </div>
          <p role="status" className="text-sm text-white/60">
            {id
              ? "验证码已发送，5 分钟内有效。"
              : binding
                ? "绑定后可使用手机号登录当前账号。"
                : "未绑定的手机号将创建新账号。已有账号请先用原方式登录，再绑定手机号。"}
          </p>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
      {!puzzle && (
        <button
          className="w-full rounded-lg bg-white h-12 font-semibold text-black disabled:opacity-40"
          disabled={!id || busy || code.length !== 6}
        >
          {busy ? "处理中…" : binding ? "确认绑定" : "登录或注册"}
        </button>
      )}
    </form>
  );
}
