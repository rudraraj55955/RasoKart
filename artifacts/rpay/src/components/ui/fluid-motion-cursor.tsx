import { useEffect, useRef, useState } from "react";

const STORAGE_KEY = "rk_motion_fx";
const CHANGE_EVENT = "rk-motion-fx-change";

export function getMotionFxEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setMotionFxEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // ignore storage quota / privacy mode errors
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: enabled }));
}

export function useMotionFxPreference() {
  const [enabled, setEnabled] = useState<boolean>(() => getMotionFxEnabled());

  useEffect(() => {
    const onChange = (e: Event) => {
      const custom = e as CustomEvent<boolean>;
      setEnabled(typeof custom.detail === "boolean" ? custom.detail : getMotionFxEnabled());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setEnabled(getMotionFxEnabled());
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return {
    enabled,
    setEnabled: setMotionFxEnabled,
    toggle: () => setMotionFxEnabled(!getMotionFxEnabled()),
  };
}

type CursorMode = "default" | "swipe" | "action" | "text";

/**
 * GPU-composited rAF Lerp Fluid Cursor + Card Spotlight & 3D Tilt Controller.
 *
 * Performance guarantees:
 * - Activates ONLY on fine desktop pointers `(hover: hover) and (pointer: fine)`
 * - Auto-disabled under `prefers-reduced-motion: reduce` or user toggle
 * - Auto-sleeps its `requestAnimationFrame` loop once cursor settles (`<= 0.25px`) => 0% idle CPU
 * - Uses `transform: translate3d(...)` and CSS custom properties only => zero layout reflow
 */
export function FluidMotionCursor() {
  const { enabled } = useMotionFxPreference();
  const [eligible, setEligible] = useState(false);

  const ringRef = useRef<HTMLDivElement | null>(null);
  const dotRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const pillLabelRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    const sync = () => {
      setEligible(finePointer.matches && !reducedMotion.matches);
    };
    sync();

    finePointer.addEventListener?.("change", sync);
    reducedMotion.addEventListener?.("change", sync);
    return () => {
      finePointer.removeEventListener?.("change", sync);
      reducedMotion.removeEventListener?.("change", sync);
    };
  }, []);

  const active = enabled && eligible;

  useEffect(() => {
    const root = document.documentElement;
    if (!active) {
      root.classList.remove("rk-fx-active");
      return;
    }
    root.classList.add("rk-fx-active");

    let targetX = -200;
    let targetY = -200;
    let ringX = -200;
    let ringY = -200;
    let dotX = -200;
    let dotY = -200;
    let visible = false;
    let pressing = false;
    let mode: CursorMode = "default";
    let customLabel = "SWIPE";
    let rafId: number | null = null;
    let lastTiltEl: HTMLElement | null = null;

    const applyVisualState = () => {
      const ring = ringRef.current;
      const dot = dotRef.current;
      const pill = pillRef.current;
      const pillLabel = pillLabelRef.current;
      if (!ring || !dot || !pill) return;

      ring.dataset.mode = mode;
      ring.dataset.visible = visible ? "1" : "0";
      ring.dataset.pressing = pressing ? "1" : "0";

      dot.dataset.mode = mode;
      dot.dataset.visible = visible ? "1" : "0";
      dot.dataset.pressing = pressing ? "1" : "0";

      pill.dataset.mode = mode;
      pill.dataset.visible = visible && mode === "swipe" ? "1" : "0";
      pill.dataset.pressing = pressing ? "1" : "0";

      if (pillLabel && pillLabel.textContent !== customLabel) {
        pillLabel.textContent = customLabel;
      }
    };

    const tick = () => {
      const ringLerp = 0.17;
      const dotLerp = 0.48;

      ringX += (targetX - ringX) * ringLerp;
      ringY += (targetY - ringY) * ringLerp;
      dotX += (targetX - dotX) * dotLerp;
      dotY += (targetY - dotY) * dotLerp;

      const rx = ringX.toFixed(2);
      const ry = ringY.toFixed(2);
      const dx = dotX.toFixed(2);
      const dy = dotY.toFixed(2);

      if (ringRef.current) {
        ringRef.current.style.setProperty("--rk-x", `${rx}px`);
        ringRef.current.style.setProperty("--rk-y", `${ry}px`);
      }
      if (pillRef.current) {
        pillRef.current.style.setProperty("--rk-x", `${rx}px`);
        pillRef.current.style.setProperty("--rk-y", `${ry}px`);
      }
      if (dotRef.current) {
        dotRef.current.style.setProperty("--rk-x", `${dx}px`);
        dotRef.current.style.setProperty("--rk-y", `${dy}px`);
      }

      const settled =
        Math.abs(targetX - ringX) <= 0.25 &&
        Math.abs(targetY - ringY) <= 0.25 &&
        Math.abs(targetX - dotX) <= 0.25 &&
        Math.abs(targetY - dotY) <= 0.25;

      if (!settled) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    const scheduleTick = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const resetLastTilt = () => {
      if (lastTiltEl) {
        lastTiltEl.style.setProperty("--tilt-rx", "0deg");
        lastTiltEl.style.setProperty("--tilt-ry", "0deg");
        lastTiltEl = null;
      }
    };

    const resolveTargetMode = (el: HTMLElement | null): { mode: CursorMode; label: string } => {
      if (!el) return { mode: "default", label: "SWIPE" };

      // Text entry & native inputs always stay clean & unobstructed
      if (el.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]')) {
        return { mode: "text", label: "SWIPE" };
      }

      // Interactive controls inside a swipe stage restore crisp action feel
      const interactive = el.closest(
        'button, a, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], [data-cursor="action"]',
      ) as HTMLElement | null;
      if (interactive) {
        return { mode: "action", label: interactive.dataset.cursorLabel || "VIEW" };
      }

      // Explicit swipe / drag zone (e.g. JSW-style showcase deck)
      const swipeZone = el.closest('[data-cursor="swipe"]') as HTMLElement | null;
      if (swipeZone) {
        return { mode: "swipe", label: swipeZone.dataset.cursorLabel || "SWIPE" };
      }

      return { mode: "default", label: "SWIPE" };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== "mouse" && e.pointerType !== "pen") return;

      const firstMove = !visible;
      targetX = e.clientX;
      targetY = e.clientY;
      if (firstMove) {
        ringX = targetX;
        ringY = targetY;
        dotX = targetX;
        dotY = targetY;
        visible = true;
      }

      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      const next = resolveTargetMode(targetEl);
      if (next.mode !== mode || next.label !== customLabel || firstMove) {
        mode = next.mode;
        customLabel = next.label;
        applyVisualState();
      }

      // Spotlight glow tracking on any `[data-spotlight]` surface
      const spotEl = targetEl?.closest("[data-spotlight]") as HTMLElement | null;
      if (spotEl) {
        const rect = spotEl.getBoundingClientRect();
        spotEl.style.setProperty("--spot-x", `${(e.clientX - rect.left).toFixed(1)}px`);
        spotEl.style.setProperty("--spot-y", `${(e.clientY - rect.top).toFixed(1)}px`);
      }

      // Subtle 3D perspective tilt on `[data-tilt]` showcase cards
      const tiltEl = targetEl?.closest("[data-tilt]") as HTMLElement | null;
      if (tiltEl !== lastTiltEl) {
        resetLastTilt();
      }
      if (tiltEl) {
        const rect = tiltEl.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const nx = (e.clientX - rect.left) / rect.width - 0.5;
          const ny = (e.clientY - rect.top) / rect.height - 0.5;
          const maxDeg = Number(tiltEl.dataset.tiltMax || 5);
          tiltEl.style.setProperty("--tilt-rx", `${(-ny * maxDeg * 2).toFixed(2)}deg`);
          tiltEl.style.setProperty("--tilt-ry", `${(nx * maxDeg * 2).toFixed(2)}deg`);
          lastTiltEl = tiltEl;
        }
      }

      scheduleTick();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      pressing = true;
      applyVisualState();
    };

    const onPointerUp = () => {
      if (!pressing) return;
      pressing = false;
      applyVisualState();
    };

    const onMouseLeaveWindow = (e: MouseEvent) => {
      if (!e.relatedTarget) {
        visible = false;
        pressing = false;
        resetLastTilt();
        applyVisualState();
      }
    };

    const onBlur = () => {
      visible = false;
      pressing = false;
      resetLastTilt();
      applyVisualState();
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("pointercancel", onPointerUp, { passive: true });
    document.addEventListener("mouseout", onMouseLeaveWindow);
    window.addEventListener("blur", onBlur);

    return () => {
      root.classList.remove("rk-fx-active");
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resetLastTilt();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      document.removeEventListener("mouseout", onMouseLeaveWindow);
      window.removeEventListener("blur", onBlur);
    };
  }, [active]);

  if (!active) return null;

  return (
    <>
      {/* Layer 1: Fluid inertia follower ring (works across Public Frontend + Admin + Merchant) */}
      <div
        ref={ringRef}
        aria-hidden="true"
        className="rk-cursor-ring"
        data-mode="default"
        data-visible="0"
        data-pressing="0"
      />

      {/* Layer 2: Tight-tracking micro core dot */}
      <div
        ref={dotRef}
        aria-hidden="true"
        className="rk-cursor-dot"
        data-mode="default"
        data-visible="0"
        data-pressing="0"
      />

      {/* Layer 3: JSW-style frosted glass "↔ SWIPE" contextual pill */}
      <div
        ref={pillRef}
        aria-hidden="true"
        className="rk-cursor-pill"
        data-mode="default"
        data-visible="0"
        data-pressing="0"
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="shrink-0 text-cyan-300"
        >
          <path
            d="M5.5 4.5L2 8L5.5 11.5M10.5 4.5L14 8L10.5 11.5M2.75 8H13.25"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span ref={pillLabelRef}>SWIPE</span>
      </div>
    </>
  );
}
