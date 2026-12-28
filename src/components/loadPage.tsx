import { useEffect, useState, type ComponentType } from "react";

// These pages start data requests on mount. Reveal the route as soon as its
// module arrives, without holding the loading fallback through another delay.
export function loadPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  let cached: ComponentType<P> | undefined;
  return function Page(props: P) {
    const [View, setView] = useState(() => cached);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (View) return;
      let active = true;
      load().then(module => {
        cached = module.default;
        if (active) setView(() => module.default);
      }, () => { if (active) setFailed(true); });
      return () => { active = false; };
    }, [View]);
    if (failed) throw new Error("Page module unavailable");
    return View ? <View {...props} /> : <div className="route-loading" role="status">正在加载…</div>;
  };
}
