"use client";

import { useState } from "react";

/**
 * A hotlinked logo preview. The admin's browser loads it straight from the logo host, so a broken
 * logo shows up here without TV Tender ever fetching it. Spans only, so it can sit inside a button.
 */
export function LogoThumb({ src, label, active }: { src: string | null; label: string; active?: boolean }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={`logo-thumb${active ? " active" : ""}`} title={src ?? undefined} aria-current={active ? "true" : undefined}>
      <span className="logo-box">
        {!src ? (
          <span className="muted">none</span>
        ) : broken ? (
          <span className="error">broken</span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- external hotlinked image, by design
          <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        )}
      </span>
      <span className="logo-label">{label}</span>
    </span>
  );
}
