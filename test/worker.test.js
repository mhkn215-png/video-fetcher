import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { parseYouTubeId, isAllowedHost } from "../src/index.js";

const env = { ALLOWED_HOSTS: "archive.org,upload.wikimedia.org", MAX_DOWNLOAD_BYTES: "1000", ASSETS: { fetch: () => new Response("asset") } };
const call = (path) => worker.fetch(new Request("https://x.test" + path), env);

test("parses YouTube ids", () => {
  assert.equal(parseYouTubeId(new URL("https://www.youtube.com/watch?v=dQw4w9WgXcQ")), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeId(new URL("https://youtu.be/dQw4w9WgXcQ")), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeId(new URL("https://www.youtube.com/shorts/dQw4w9WgXcQ")), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeId(new URL("https://evil.com/watch?v=dQw4w9WgXcQ")), null);
  assert.equal(parseYouTubeId(new URL("https://www.youtube.com/watch?v=bad")), null);
});

test("host allowlist matches subdomains but not lookalikes", () => {
  const a = ["archive.org"];
  assert.ok(isAllowedHost("ia800.us.archive.org", a));
  assert.ok(isAllowedHost("archive.org", a));
  assert.ok(!isAllowedHost("evilarchive.org", a));
  assert.ok(!isAllowedHost("archive.org.evil.com", a));
});

test("api validation errors", async () => {
  assert.equal((await call("/api/info")).status, 400);
  assert.equal((await call("/api/info?url=http://archive.org/a.mp4")).status, 400);
  assert.equal((await call("/api/info?url=https://evil.com/a.mp4")).status, 422);
  assert.equal((await call("/api/download?url=https://evil.com/a.mp4")).status, 403);
  assert.equal((await call("/api/download?url=https://youtu.be/dQw4w9WgXcQ")).status, 403);
  assert.equal((await call("/api/nope")).status, 404);
  assert.equal((await call("/api/health")).status, 200);
});

test("static assets fall through", async () => {
  assert.equal(await (await call("/")).text(), "asset");
});
