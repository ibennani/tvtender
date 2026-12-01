/** Letters and digits only: "BBC One" → "bbcone", "A&E" → "aande", "Sky Sports+" → "skysportsplus". */
export const compact = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/\+/g, "plus")
    .replace(/[^a-z0-9]/g, "");
