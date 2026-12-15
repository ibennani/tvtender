// Rules of the saved player lists (src/lib/list-cache.ts), with a fake builder instead of the database:
//   node --test e2e/list-cache-rules.test.mjs
// Covers: identical bytes saved and served, ETag and 304, invalidation, the 80 % rule, errors keep the saved copy,
// and one build for several requests at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The folder is read when the module loads, so set it first.
process.env.LIST_CACHE_DIR = mkdtempSync(join(tmpdir(), "list-cache-test-"));
const L = await import("../src/lib/list-cache.ts");

const enc = new TextEncoder();
let items = ["a", "b", "c", "d", "e"];
let builds = 0;
let fail = false;
let slowMs = 0;
L.setBuilderForTests(async (_ctx, _endpoint, params) => {
  builds++;
  if (fail) throw new Error("provider said no");
  return {
    contentType: "application/json; charset=utf-8",
    body: (tick) =>
      new ReadableStream({
        async start(c) {
          tick(items.length);
          if (slowMs) await new Promise((r) => setTimeout(r, slowMs));
          for (const x of items) c.enqueue(enc.encode(JSON.stringify({ x, cat: params.category ?? null }) + "\n"));
          c.close();
        },
      }),
  };
});

const ctx = { source: { id: "src1" }, login: { id: "login1" } };
const want = () => items.map((x) => JSON.stringify({ x, cat: null }) + "\n").join("");
const req = (headers = {}) => new Request("http://x/player_api.php", { headers });
const serve = (headers, params) => L.serveList(req(headers), ctx, "live-streams", params ?? {});
// The client can finish reading before the file is saved (the save flushes after the stream ends): let it settle.
const settle = () => new Promise((r) => setTimeout(r, 30));
const raw = async (res) => {
  const text = await res.text();
  await settle();
  return text;
};

test("first answer is streamed and saved; the next one is the same bytes from disk", async () => {
  const first = await serve({});
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("content-encoding"), null, "answers leave unpacked (Next drops Content-Encoding)");
  assert.equal(first.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(first.headers.get("cache-control"), "private, max-age=0, must-revalidate");
  assert.equal(await raw(first), want());

  const again = await serve({});
  assert.ok(again.headers.get("etag"), "etag present");
  assert.equal(await raw(again), want());
  assert.equal(builds, 1, "second request was served from disk, not built again");
});

test("a matching etag gets 304 with no body", async () => {
  const withEtag = await serve({});
  const etag = withEtag.headers.get("etag");
  await raw(withEtag);
  const notModified = await serve({ "if-none-match": etag });
  assert.equal(notModified.status, 304);
  assert.equal(await notModified.text(), "");
});

test("invalidation (config) drops the saved answer; the next request builds it again", async () => {
  await serve({ "accept-encoding": "identity" }).then(raw);
  items = ["a", "b", "c", "d", "e", "f"];
  L.invalidateLists("src1", { loginId: "login1" });
  const fresh = await serve({ "accept-encoding": "identity" });
  assert.equal(await raw(fresh), want());
});

test("several requests at once share one build", async () => {
  L.invalidateLists("src1");
  const before = builds;
  slowMs = 50;
  const all = await Promise.all([1, 2, 3].map(() => serve({ "accept-encoding": "identity" }).then(raw)));
  slowMs = 0;
  for (const body of all) assert.equal(body, want());
  assert.equal(builds - before, 1);
});

test("a change while building is not saved", async () => {
  items = ["one", "two"];
  L.invalidateLists("src1");
  slowMs = 80;
  const running = serve({ "accept-encoding": "identity" }).then(raw);
  await new Promise((r) => setTimeout(r, 10));
  items = ["one", "two", "three"];
  L.invalidateLists("src1");
  slowMs = 0;
  await running;
  const next = await serve({ "accept-encoding": "identity" }).then(raw);
  assert.equal(next, want(), "the answer after the change reflects the change");
});

// A saved answer marked stale by a sync is still sent at once; the new one is built in the background.
const rebuilt = () => new Promise((r) => setTimeout(r, 250));
const plain = () => serve({ "accept-encoding": "identity" }).then(raw);

test("after a provider sync (data), the saved answer is sent at once and an empty or much smaller build doesn't replace it", async () => {
  items = ["a", "b", "c", "d", "e"];
  L.invalidateLists("src1", { loginId: "login1" });
  const saved = await plain();
  assert.equal(saved, want());

  const stale = await serve({ "accept-encoding": "identity" });
  L.invalidateLists("src1", { data: true });
  items = [];
  const during = await serve({ "accept-encoding": "identity" });
  assert.equal(during.headers.get("x-list-cache"), "stale", "marked as being rebuilt");
  assert.equal(await raw(during), saved, "the saved answer is sent while the empty one is built");
  await rebuilt();
  assert.equal(await plain(), saved, "empty build kept the saved answer");
  assert.equal((await serve({ "accept-encoding": "identity" })).headers.get("x-list-cache"), "hit", "kept answer counts as fresh");
  void stale;

  items = ["a"];
  for (const n of [1, 2]) {
    L.invalidateLists("src1", { data: true });
    assert.equal(await plain(), saved, `short build ${n} sends the saved answer`);
    await rebuilt();
    assert.equal(await plain(), saved, `1 of 5 items kept the saved answer (${n})`);
  }
  L.invalidateLists("src1", { data: true });
  assert.equal(await plain(), saved, "sent while the third identical build runs");
  await rebuilt();
  assert.equal(await plain(), JSON.stringify({ x: "a", cat: null }) + "\n", "third identical build is accepted");
});

test("a failed rebuild after a provider sync serves the saved answer", async () => {
  items = ["p", "q", "r"];
  L.invalidateLists("src1", { loginId: "login1" });
  const saved = await serve({ "accept-encoding": "identity" }).then(raw);
  L.invalidateLists("src1", { data: true });
  fail = true;
  const answer = await serve({ "accept-encoding": "identity" }).then(raw);
  fail = false;
  assert.equal(answer, saved);
});

test("a config change serves the new answer, not the saved one", async () => {
  items = ["m"];
  L.invalidateLists("src1", { loginId: "login1" });
  await serve({ "accept-encoding": "identity" }).then(raw);
  items = ["n"];
  L.invalidateLists("src1", { loginId: "login1" });
  assert.equal(await serve({ "accept-encoding": "identity" }).then(raw), JSON.stringify({ x: "n", cat: null }) + "\n");
});

test("different parameters are different saved answers", async () => {
  items = ["k"];
  L.invalidateLists("src1");
  const a = await serve({ "accept-encoding": "identity" }, {}).then(raw);
  const b = await serve({ "accept-encoding": "identity" }, { category: "7" }).then(raw);
  assert.equal(a, JSON.stringify({ x: "k", cat: null }) + "\n");
  assert.equal(b, JSON.stringify({ x: "k", cat: "7" }) + "\n");
});

test("a change made inside a provider sync keeps the saved answer (data), outside one it drops it", async () => {
  items = ["s1", "s2", "s3"];
  L.invalidateLists("src1", { loginId: "login1" });
  const saved = await plain();
  items = ["s1"];
  await L.asSync(async () => L.invalidateLists("src1")); // e.g. relinking custom lists during a sync
  const during = await serve({ "accept-encoding": "identity" });
  assert.equal(during.headers.get("x-list-cache"), "stale", "kept, and rebuilt in the background");
  assert.equal(await raw(during), saved);
  await rebuilt();
  items = ["t1", "t2", "t3"];
  await L.asSync(async () => L.invalidateLists("src1", { hard: true })); // carry-over of hidden channels
  const hard = await serve({ "accept-encoding": "identity" });
  assert.equal(hard.headers.get("x-list-cache"), "miss", "a hard change in a sync still drops it");
  assert.equal(await raw(hard), want());
});
