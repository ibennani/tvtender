"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import type { NewCategoriesState } from "../../player-actions";

// Plain labels with a line of what happens, so the choice reads without the code words behind it.
const LIVE = [
  { value: "visible", label: "Show", sub: "TVs see them straight away." },
  { value: "hidden", label: "Hide", sub: "Downloaded and stored, but TVs don't see them until you show them." },
  { value: "skip", label: "Don't import", sub: "Not downloaded at all; their channels are skipped at every sync." },
];
const FILMS = [
  { value: "visible", label: "Show", sub: "TVs see them straight away." },
  { value: "hidden", label: "Hide", sub: "TVs don't see them until you show them." },
];

/**
 * What a playlist does with categories that appear in a later sync. Native radio buttons, so the arrow keys,
 * Space and screen readers work as usual; the status line is a live region that reads out the saved result.
 */
export function NewCategories({
  action,
  sourceId,
  live,
  films,
}: {
  action: (prev: NewCategoriesState, formData: FormData) => Promise<NewCategoriesState>;
  sourceId: string;
  live: string;
  films: string;
}) {
  const [state, formAction] = useActionState(action, {});
  return (
    <form action={formAction} className="card new-categories">
      <input type="hidden" name="sourceId" value={sourceId} />
      <p className="hint" style={{ margin: "0 0 12px" }}>
        Categories the provider adds in a later sync start with the choice you make here. Existing categories keep theirs.
      </p>
      <div className="new-categories-groups">
        <fieldset className="radio-cards">
          <legend>Live TV</legend>
          {LIVE.map((o) => (
            <label key={o.value} className="radio-card">
              <input type="radio" name="live" value={o.value} defaultChecked={o.value === live} />
              <span>
                <strong>{o.label}</strong>
                <span className="sub">{o.sub}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset className="radio-cards">
          <legend>Films &amp; series</legend>
          {FILMS.map((o) => (
            <label key={o.value} className="radio-card">
              <input type="radio" name="films" value={o.value} defaultChecked={o.value === films} />
              <span>
                <strong>{o.label}</strong>
                <span className="sub">{o.sub}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </div>
      <div className="new-categories-save">
        <SubmitButton pendingText="Saving…">Save new-category settings</SubmitButton>
        <p
          role="status"
          aria-live="polite"
          className={state.error ? "new-categories-status error" : "new-categories-status"}
        >
          {state.error ?? state.message ?? ""}
        </p>
      </div>
    </form>
  );
}
