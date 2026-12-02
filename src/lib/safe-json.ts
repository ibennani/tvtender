// Options for stream-json's parsers when reading third-party JSON (a provider's channel list, the
// iptv-org index). stream-json 1.x writes keys onto plain objects as they come, so a "__proto__" key
// would replace that object's prototype (GHSA-mjw6-4jj6-33hc). Dropping those keys keeps every value a
// plain object with plain data. (`reviver` reaches the Assembler at runtime; the types leave it out.)
import type { StreamOptions } from "stream-json/streamers/StreamBase";

const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);

export const safeJsonOptions = {
  reviver: (key: string, value: unknown) => (UNSAFE.has(key) ? undefined : value),
} as StreamOptions;
