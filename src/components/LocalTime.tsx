"use client";

import { useEffect, useState } from "react";

/**
 * A time shown in the viewer's own time zone ("8:30 PM", or "Tue 8:30 PM" when it isn't today).
 * The server doesn't know that zone, so it renders UTC first and the browser replaces it.
 */
export function LocalTime({ iso }: { iso: string }) {
  const [text, setText] = useState(() =>
    new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }) + " UTC",
  );
  useEffect(() => {
    const d = new Date(iso);
    const today = d.toDateString() === new Date().toDateString();
    setText(
      (today ? "" : d.toLocaleDateString("en-US", { weekday: "short" }) + " ") +
        d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
    );
  }, [iso]);
  return <time dateTime={iso}>{text}</time>;
}
