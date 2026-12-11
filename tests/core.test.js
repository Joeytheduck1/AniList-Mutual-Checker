"use strict";
const test = require("node:test");
const assert = require("node:assert");
const Core = require("../docs/mutual-checker-core.js");
const { createApi } = require("./mock-api.js");

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    data,
  };
}

function options(extra = {}) {
  const sleeps = [];
  return {
    sleeps,
    sleep: async (ms) => { sleeps.push(ms); },
    storage: memoryStorage(),
    ...extra,
  };
}

test("compare finds one-sided follows", () => {
  const u = (id) => ({ id, name: `u${id}`, avatar: { large: `a${id}` } });
  const r = Core.compare([u(1), u(2), u(3)], [u(2), u(3), u(4), u(5)]);
  assert.deepStrictEqual(r.notBack.map((x) => x.name), ["u4", "u5"]);
  assert.deepStrictEqual(r.fans.map((x) => x.name), ["u1"]);
  assert.deepStrictEqual(r.counts, { followers: 3, following: 4, mutual: 2 });
  assert.strictEqual(r.notBack[0].avatar, "a4");
});

test("load downloads both lists, waits between every request and saves the result", async () => {
  const api = createApi();
  const o = options({ fetch: api.fetch });
  const statuses = [];
  o.onStatus = (s) => statuses.push(s);
  const data = await Core.load("tester", o);

  assert.deepStrictEqual(data.notBack.map((x) => x.name), ["user0002", "user0003"]);
  assert.strictEqual(data.fans.length, 5);
  assert.deepStrictEqual(data.counts, { followers: 123, following: 120, mutual: 118 });
  assert.strictEqual(data.user.name, "Tester");
  // 1 user lookup + 3 follower pages + 3 following pages = 7 requests, so 6 gaps of 2.1 s
  assert.strictEqual(api.calls.length, 7);
  assert.strictEqual(o.sleeps.length, 6);
  assert.ok(o.sleeps.every((ms) => ms === 2100));
  assert.ok(statuses.includes("Loading followers... 50 / 123"));

  // Saved results are reused without downloading again
  const again = await Core.load("TESTER", o);
  assert.strictEqual(again.fromCache, true);
  assert.strictEqual(api.calls.length, 7);
  assert.ok(o.storage.getItem("mutualChecker:tester"));
});

test("saved results expire when sidebar counts change or after 7 days", () => {
  const storage = memoryStorage();
  const entry = { time: 1000, counts: { followers: 10, following: 12 }, notBack: [], fans: [] };
  Core.writeCache("someone", entry, { storage });
  assert.ok(Core.readCache("someone", { followers: 10, following: 12 }, { storage, now: () => 2000 }));
  assert.strictEqual(Core.readCache("someone", { followers: 11, following: 12 }, { storage, now: () => 2000 }), null);
  assert.strictEqual(Core.readCache("someone", null, { storage, now: () => 1000 + 8 * 86400000 }), null);
  Core.clearCache("someone", { storage });
  assert.strictEqual(Core.readCache("someone", null, { storage, now: () => 2000 }), null);
});

test("a second call during a download joins it", async () => {
  const api = createApi({ username: "Joiner" });
  const o = options({ fetch: api.fetch });
  const [a, b] = await Promise.all([Core.load("joiner", o), Core.load("Joiner", o)]);
  assert.strictEqual(a, b);
  assert.strictEqual(api.calls.length, 7);
});

test("private or missing users give a clear error", async () => {
  const api = createApi({ privateUser: true, username: "Hidden" });
  await assert.rejects(Core.load("hidden", options({ fetch: api.fetch })), /private/);
});

test("429 responses wait for Retry-After and retry", async () => {
  const api = createApi({ username: "Busy", following: [2], followers: [2] });
  let first = true;
  const fetch = async (url, init) => {
    if (first) {
      first = false;
      return { status: 429, ok: false, headers: { get: (h) => (h === "Retry-After" ? "5" : null) }, json: async () => ({}) };
    }
    return api.fetch(url, init);
  };
  const o = options({ fetch });
  const data = await Core.load("busy", o);
  assert.strictEqual(data.counts.mutual, 1);
  assert.strictEqual(o.sleeps[0], 5000);
});

test("errors sent with HTTP 200 are raised", async () => {
  const fetch = async () => ({ status: 200, ok: true, headers: { get: () => null }, json: async () => ({ errors: [{ message: "Boom" }] }) });
  await assert.rejects(Core.runQuery("query { x }", {}, { fetch }), /Boom/);
});

test("stopping a download rejects with AbortError", async () => {
  const api = createApi({ username: "Stopper" });
  const controller = new AbortController();
  const o = options({ fetch: api.fetch, signal: controller.signal });
  o.sleep = async () => controller.abort();
  await assert.rejects(Core.load("stopper", o), { name: "AbortError" });
  assert.strictEqual(Core.isLoading("stopper"), false);
});

test("helpers", () => {
  assert.strictEqual(Core.requestCount(605, 612), 1 + 13 + 13);
  assert.strictEqual(Core.estimateSeconds(605, 612), 57);
  assert.strictEqual(Core.formatDuration(57), "57 seconds");
  assert.strictEqual(Core.formatDuration(300), "5 minutes");
  assert.strictEqual(Core.formatAge(0, 20 * 1000), "just now");
  assert.strictEqual(Core.formatAge(0, 3 * 86400000), "3 days ago");
  assert.deepStrictEqual(Core.countsFromTotals({ following: 612, followers: 605, mutual: 605 }), { notBack: 7, fans: 0 });
});

test("saved results match AniList's sidebar counts even when the API returns fewer accounts", async () => {
  // The API returns 120 following / 123 followers, but the sidebar says 138 / 141.
  const api = createApi({ username: "Hidden18" });
  const o = options({ fetch: api.fetch, totals: { followers: 141, following: 138, mutual: 136 } });
  const data = await Core.load("hidden18", o);
  assert.deepStrictEqual(data.anilistCounts, { followers: 141, following: 138 });
  assert.strictEqual(api.calls.length, 7);
  const again = await Core.load("hidden18", o);
  assert.strictEqual(again.fromCache, true);
  assert.strictEqual(api.calls.length, 7);
  // A real change in the sidebar still triggers a new download
  assert.strictEqual(Core.readCache("hidden18", { followers: 142, following: 138 }, o), null);
});

test("AniList's own totals are saved when the API hides some accounts", async () => {
  const api = createApi({ username: "Hides", hidden: 18 });
  const data = await Core.load("hides", options({ fetch: api.fetch }));
  assert.deepStrictEqual(data.counts, { followers: 123, following: 120, mutual: 118 });
  assert.deepStrictEqual(data.anilistCounts, { followers: 141, following: 138 });
});
