"use server";

import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth";
import { scanPlaylist, type ScanResult } from "@/lib/scan";

/** Tests one pasted link. Nothing is stored; the browser calls this a few at a time. */
export async function scanOne(url: string, countChannels: boolean): Promise<ScanResult> {
  await requireAdmin();
  return scanPlaylist(String(url).trim().slice(0, 2000), { countChannels: Boolean(countChannels) });
}

/** Audit entry per batch: how many links were tested, never the links themselves. */
export async function logScan(count: number) {
  const admin = await requireAdmin();
  await audit(admin.userId, "sources.scan", undefined, { count: Math.max(0, Math.trunc(Number(count)) || 0) });
}
