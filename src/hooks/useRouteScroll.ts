import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

// SPA routes often render only a short loading message while the previous
// list is being fetched. Native restoration runs too early in that case.
export function useRouteScroll() {
  const { key, pathname, hash } = useLocation();
  const action = useNavigationType();
  const positions = useRef(new Map<string, number>());
  const previous = useRef(pathname);

  useLayoutEffect(() => {
    const original = history.scrollRestoration;
    history.scrollRestoration = "manual";
    return () => { history.scrollRestoration = original; };
  }, []);

  useLayoutEffect(() => {
    const saved = positions.current;
    const changedPage = previous.current !== pathname;
    previous.current = pathname;
    let cancelRestore = () => {};
    if (changedPage && !hash) {
      const y = action === "POP" ? saved.get(key) ?? 0 : 0;
      // Safari can report a successful scroll on the short loading page,
      // then clamp it to zero before the next frame. Check geometry instead.
      const page = document.documentElement;
      const fits = () => page.scrollHeight - page.clientHeight + 1 >= y;
      if (!y || fits()) {
        window.scrollTo(0, y);
      } else {
        window.scrollTo(0, 0);
        const observer = new ResizeObserver(() => {
          if (!fits()) return;
          window.scrollTo(0, y);
          cancelRestore();
        });
        const gestures = ["wheel", "pointerdown", "touchstart", "keydown"];
        const timer = window.setTimeout(() => cancelRestore(), 5000);
        cancelRestore = () => {
          observer.disconnect();
          window.clearTimeout(timer);
          gestures.forEach(name => window.removeEventListener(name, cancelRestore));
        };
        gestures.forEach(name => window.addEventListener(name, cancelRestore, { passive: true }));
        observer.observe(document.body);
      }
    }

    // Record during scrolling, before unmount can shrink the document.
    let y = window.scrollY;
    const remember = () => {
      if (document.body.style.position !== "fixed") y = window.scrollY;
    };
    window.addEventListener("scroll", remember, { passive: true });
    return () => {
      cancelRestore();
      window.removeEventListener("scroll", remember);
      saved.set(key, y);
      if (saved.size > 80) saved.delete(saved.keys().next().value!);
    };
  }, [key, pathname, hash, action]);
}
