"use client";

import { LoaderCircle } from "lucide-react";
import { useFormStatus } from "react-dom";

/**
 * Submit button that shows it's busy while its form's server action runs, so slow actions (sync, test,
 * guide refresh) don't look ignored and can't be clicked twice.
 */
export function SubmitButton({
  children,
  pendingText = "Working…",
  className,
  disabled,
  title,
  confirm,
}: {
  children: React.ReactNode;
  pendingText?: string;
  className?: string;
  disabled?: boolean;
  title?: string;
  /** Asks first; the form isn't sent unless the admin agrees. */
  confirm?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={disabled || pending} aria-busy={pending} title={title}
      onClick={confirm ? (e) => { if (!window.confirm(confirm)) e.preventDefault(); } : undefined}>
      {pending ? (
        <>
          <LoaderCircle size={14} className="spin" aria-hidden="true" /> {pendingText}
        </>
      ) : (
        children
      )}
    </button>
  );
}
