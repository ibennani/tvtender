"use client";

import { useFormStatus } from "react-dom";

/** Submit button for "Check now": the check can take several seconds, so show that it's working. */
export function CheckNowButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="secondary" disabled={pending}>
      {pending ? "Checking…" : "Check now"}
    </button>
  );
}
