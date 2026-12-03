"use client";

import { useEffect, useRef } from "react";
import { Ellipsis } from "lucide-react";

/**
 * "⋯" overflow menu. Built on <details> so the items (server-action forms and links) work as plain
 * HTML; this only adds closing on an outside click or Escape. Give items the "menu-item" class.
 */
export function Menu({ label, children }: { label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  return (
    <details className="menu" ref={ref}>
      <summary className="icon-btn" aria-label={label} title={label}>
        <Ellipsis size={18} aria-hidden="true" />
      </summary>
      {/* A chosen item closes the menu (links navigate in place, so it would otherwise stay open). */}
      <div
        className="menu-pop"
        role="menu"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a, button") && ref.current) ref.current.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}
