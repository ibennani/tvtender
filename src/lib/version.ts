import pkg from "../../package.json";

// What this server runs, for Admin → Settings → About and bug reports. The release workflow builds with
// APP_VERSION set to the tag's version (and checks it matches package.json); any other build (main, a fork,
// local) is a development build of that version, told apart by its commit.
export function appVersion(): { version: string; release: boolean; commit: string | null; notesUrl: string | null } {
  const version = pkg.version;
  const release = process.env.APP_VERSION?.replace(/^v/, "") === version;
  const sha = process.env.APP_COMMIT;
  const commit = sha && sha !== "dev" ? sha.slice(0, 7) : null;
  return {
    version,
    release,
    commit,
    notesUrl: release ? `https://github.com/tvtender/tvtender/releases/tag/v${version}` : null,
  };
}
