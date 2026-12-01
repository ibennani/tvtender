"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";

/**
 * One-line list row whose details open underneath. `head` is the row content, `actions` sits at the
 * far right after the toggle (e.g. a ⋯ menu). The details stay in the page while closed, hidden.
 */
export function RowDisclosure({
  head,
  actions,
  toggleLabel,
  toggleText,
  defaultOpen = false,
  className,
  id,
  children,
}: {
  head: React.ReactNode;
  actions?: React.ReactNode;
  toggleLabel: string;
  /** Show a text button (with a small chevron) instead of the icon-only toggle. */
  toggleText?: string;
  defaultOpen?: boolean;
  className?: string;
  id?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`list-row-wrap${className ? ` ${className}` : ""}`} id={id}>
      <div className="list-row">
        {head}
        {toggleText ? (
          <button
            type="button"
            className={`text-toggle toggle${open ? " open" : ""}`}
            aria-expanded={open}
            title={toggleLabel}
            onClick={() => setOpen(!open)}
          >
            {toggleText}
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className={`icon-btn toggle${open ? " open" : ""}`}
            aria-expanded={open}
            aria-label={toggleLabel}
            title={toggleLabel}
            onClick={() => setOpen(!open)}
          >
            <ChevronDown size={18} aria-hidden="true" />
          </button>
        )}
        {actions}
      </div>
      <div className="row-detail" hidden={!open}>
        {children}
      </div>
    </div>
  );
}
