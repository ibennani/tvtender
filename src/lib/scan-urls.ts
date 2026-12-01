// Pure helpers for the playlist scanner, safe to use in the browser.

/** URLs from pasted text: anything starting with http(s)://, or bare host/get.php lines. Deduplicated. */
export function extractUrls(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const found = line.match(/https?:\/\/[^\s"'<>]+/gi);
    if (found) out.push(...found);
    else if (/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?\/\S*$/i.test(line.trim())) out.push(`http://${line.trim()}`);
  }
  return [...new Set(out.map((u) => u.replace(/[),.;]+$/, "")))];
}

/**
 * Same provider login (host + username + password), to flag duplicates that differ only in output
 * type etc. The password is part of it: the same username with another password is a different test.
 */
export function accountKey(url: string): string {
  try {
    const u = new URL(url);
    const user = u.searchParams.get("username");
    return user ? `${u.host.toLowerCase()}|${user}|${u.searchParams.get("password") ?? ""}` : url;
  } catch {
    return url;
  }
}
