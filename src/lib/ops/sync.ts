// "Sync now" shared by the admin page and the MCP start_sync tool.
import { audit } from "../audit";
import { isSyncRunning, startChannelSync } from "../sync";
import type { Via } from "./players";

/** Starts a channel sync in the background. `alreadyRunning` = one was running, so nothing new was started. */
export async function startPlaylistSync(actorId: string, sourceId: string, via?: Via) {
  const alreadyRunning = isSyncRunning(sourceId);
  if (!alreadyRunning) startChannelSync(sourceId);
  await audit(actorId, "source.sync", sourceId, via?.via ? { via: via.via, tokenId: via.tokenId ?? null } : undefined);
  return { started: !alreadyRunning, alreadyRunning };
}
