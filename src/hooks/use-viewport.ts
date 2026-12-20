"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

// Phones and tablets: a touch screen as the main pointer, or any narrow window.
const COMPACT_QUERY = "(pointer: coarse), (max-width: 767px)";

function subscribeCompact(onChange: () => void) {
  const mq = window.matchMedia(COMPACT_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** True on phones and tablets, where long forms open full-screen in steps. */
export function useCompactScreen(): boolean {
  return useSyncExternalStore(
    subscribeCompact,
    () => window.matchMedia(COMPACT_QUERY).matches,
    () => false
  );
}

export type VisibleViewport = {
  /** Height of the part of the page the user can see, above the keyboard. */
  height: number | null;
  /** How far the visible part is scrolled down (iOS moves it when typing). */
  offsetTop: number;
  /** The on-screen keyboard is taking a large share of the screen. */
  keyboardOpen: boolean;
};

/**
 * Tracks the visible part of the page. Chrome on Android resizes the whole
 * layout when the keyboard opens (the viewport's interactive-widget setting),
 * but Safari on iPhone and iPad only shrinks the visual viewport, so this is
 * the fallback that keeps full-screen panels sized above the keyboard there.
 */
export function useVisibleViewport(active: boolean): VisibleViewport {
  const [state, setState] = useState<VisibleViewport>({ height: null, offsetTop: 0, keyboardOpen: false });

  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    const vv = window.visualViewport;
    // Tallest height seen at the current width; resets when the screen rotates.
    let tallest = 0;
    let width = 0;

    const read = () => {
      const h = vv ? vv.height : window.innerHeight;
      const w = vv ? vv.width : window.innerWidth;
      if (Math.abs(w - width) > 1) { width = w; tallest = 0; }
      // The full-screen height without a keyboard. Chrome may already have shrunk
      // the layout, so the screen size is the best reference on first read.
      tallest = Math.max(tallest, h, Math.min(window.screen?.height || 0, window.outerHeight || 0) * 0.85);
      setState({
        height: Math.round(h),
        offsetTop: vv ? Math.round(vv.offsetTop) : 0,
        keyboardOpen: h < tallest * 0.75,
      });
    };

    read();
    vv?.addEventListener("resize", read);
    vv?.addEventListener("scroll", read);
    window.addEventListener("resize", read);
    return () => {
      vv?.removeEventListener("resize", read);
      vv?.removeEventListener("scroll", read);
      window.removeEventListener("resize", read);
    };
  }, [active]);

  return state;
}

/**
 * Scrolls a focused field into view inside its scroll area. Waits for the
 * keyboard to finish opening, then shows the whole field with its label when
 * it fits, otherwise just the input.
 */
export function revealField(el: Element | null, delay = 60) {
  if (!el || !(el instanceof HTMLElement)) return;
  if (!el.matches("input, textarea, select, [data-reveal]")) return;
  window.setTimeout(() => {
    if (!el.isConnected) return;
    const area = el.closest<HTMLElement>("[data-scroll-body]");
    const wrap = el.closest<HTMLElement>("[data-field]");
    const target = wrap && area && wrap.getBoundingClientRect().height <= area.clientHeight ? wrap : el;
    target.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, delay);
}
