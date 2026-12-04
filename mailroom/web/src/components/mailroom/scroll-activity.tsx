"use client";

import { useEffect } from "react";

const SCROLL_IDLE_MS = 750;

/**
 * Marks any actively scrolling element with `data-mr-scrolling="true"` for a short cooldown
 * so global CSS can reveal overlay scrollbars while scrolling and hide them once idle.
 */
export function ScrollActivityObserver() {
  useEffect(() => {
    const timers = new Map<Element, ReturnType<typeof setTimeout>>();

    const onScroll = (event: Event) => {
      const raw = event.target;
      const el = raw instanceof Document ? raw.documentElement : raw instanceof Element ? raw : null;
      if (!el) return;

      if (el.getAttribute("data-mr-scrolling") !== "true") {
        el.setAttribute("data-mr-scrolling", "true");
      }
      const prev = timers.get(el);
      if (prev) clearTimeout(prev);
      timers.set(
        el,
        setTimeout(() => {
          el.removeAttribute("data-mr-scrolling");
          timers.delete(el);
        }, SCROLL_IDLE_MS),
      );
    };

    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true });
      for (const [el, t] of timers) {
        clearTimeout(t);
        el.removeAttribute("data-mr-scrolling");
      }
      timers.clear();
    };
  }, []);

  return null;
}
