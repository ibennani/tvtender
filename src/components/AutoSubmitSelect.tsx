"use client";

import { useFormStatus } from "react-dom";

type Option = { value: string; label: string; group?: string };

/** A select that saves as soon as it changes (no separate Save button). Must sit inside a <form>. */
export function AutoSubmitSelect({ name, value, options, label }: { name: string; value: string; options: Option[]; label: string }) {
  const { pending } = useFormStatus();
  return (
    <>
      <select
        name={name}
        defaultValue={value}
        aria-label={label}
        disabled={pending}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        style={{ margin: 0, width: "auto" }}
      >
        {[...new Set(options.map((o) => o.group))].map((g) => {
          const opts = options.filter((o) => o.group === g).map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ));
          return g ? <optgroup key={g} label={g}>{opts}</optgroup> : opts;
        })}
      </select>
      {pending && <span className="muted"> saving…</span>}
    </>
  );
}
