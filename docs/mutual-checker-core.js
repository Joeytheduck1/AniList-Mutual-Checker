/*
 * Mutual Checker for AniList: shared core
 *
 * Downloads a user's Followers and Following lists from the public AniList API,
 * works out who doesn't follow back and who isn't followed back, and saves the
 * result in the browser. Used by both the website (index.html) and the userscript,
 * so fixes here apply to both.
 *
 * Not affiliated with AniList. Only public data is read, and nothing leaves the browser.
 */
// `var` so the userscript (via @require) and plain <script> pages can both see it.
// eslint-disable-next-line no-var
var MutualCheckerCore = (function () {
  "use strict";

  const VERSION = "1.0.2";
  const API_URL = "https://graphql.anilist.co";
  const REQUEST_INTERVAL_MS = 2100; // AniList is currently limited to 30 requests a minute (90 normally)
  const PER_PAGE = 50; // the most AniList allows
  const MAX_RETRIES = 3;
  const CACHE_DAYS = 7; // saved results are reused for at most this long
  const CACHE_PREFIX = "mutualChecker:";

  const defaultSleep = (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError());
      const timer = setTimeout(done, ms);
      function done() {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }
      function onAbort() {
        clearTimeout(timer);
        reject(abortError());
      }
      signal?.addEventListener("abort", onAbort, { once: true });
    });

  function abortError() {
    const error = new Error("Stopped.");
    error.name = "AbortError";
    return error;
  }

  // Options shared by the functions below. Anything not given falls back to the browser's own.
  function env(options = {}) {
    return {
      fetch: options.fetch || ((...args) => globalThis.fetch(...args)),
      sleep: options.sleep || defaultSleep,
      storage: options.storage !== undefined ? options.storage : safeLocalStorage(),
      now: options.now || Date.now,
      signal: options.signal || null,
      interval: options.interval != null ? options.interval : REQUEST_INTERVAL_MS,
      onStatus: options.onStatus || (() => {}),
      onProgress: options.onProgress || (() => {}),
    };
  }

  function safeLocalStorage() {
    try {
      return globalThis.localStorage || null;
    } catch {
      return null; // some browsers throw when storage is blocked
    }
  }

  // ---------- API ----------

  async function runQuery(query, variables, options) {
    const e = env(options);
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      if (e.signal?.aborted) throw abortError();
      let response;
      try {
        response = await e.fetch(API_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ query, variables }),
          signal: e.signal || undefined,
        });
      } catch (error) {
        if (error?.name === "AbortError") throw abortError();
        throw new Error("Couldn't reach AniList. Check your connection and try again.");
      }

      if (response.status === 429) {
        const delay = Number(response.headers.get("Retry-After")) || 60;
        e.onStatus(`Rate limit reached. Waiting ${delay} seconds...`);
        e.onProgress({ phase: "rateLimit", wait: delay });
        await e.sleep(delay * 1000, e.signal);
        continue;
      }

      const result = await response.json().catch(() => ({}));
      const errors = result.errors || [];

      // AniList can send errors with HTTP 200, so always check the body.
      if (errors.some((err) => err.status === 429)) {
        e.onStatus("Rate limit reached. Waiting 60 seconds...");
        e.onProgress({ phase: "rateLimit", wait: 60 });
        await e.sleep(60000, e.signal);
        continue;
      }
      if (errors.length) {
        const error = new Error(errors.map((err) => err.message).join("; "));
        error.status = errors[0].status;
        throw error;
      }
      if (response.status === 403) throw new Error("AniList's API is unavailable right now (HTTP 403). Try again later.");
      if (!response.ok) throw new Error(`AniList returned HTTP ${response.status}.`);

      return result.data;
    }
    throw new Error("AniList rate limiting persisted after several retries. Wait a minute and try again.");
  }

  async function getUser(username, options) {
    let data;
    try {
      data = await runQuery(
        `query ($name: String) { User(name: $name) { id name avatar { large } siteUrl } }`,
        { name: username },
        options
      );
    } catch (error) {
      if (error.status === 404 || /not found|private/i.test(error.message)) {
        throw new Error(`User not found: ${username}. The profile might be private; only public profiles can be checked.`);
      }
      throw error;
    }
    if (!data?.User) throw new Error(`User not found: ${username}`);
    const u = data.User;
    return { id: u.id, name: u.name, avatar: u.avatar?.large || "", url: u.siteUrl || `https://anilist.co/user/${encodeURIComponent(u.name)}/` };
  }

  // type is "followers" or "following". total is an optional expected count for progress.
  async function getConnections(userId, type, total, options) {
    const e = env(options);
    const query = `
      query ($userId: Int!, $page: Int!) {
        Page(page: $page, perPage: ${PER_PAGE}) {
          pageInfo { hasNextPage total }
          ${type}(userId: $userId, sort: USERNAME) { id name avatar { large } }
        }
      }`;
    const users = [];
    let page = 1;
    let expected = total || null;
    let apiTotal = null;
    while (true) {
      e.onStatus(`Loading ${type}... ${users.length}${expected ? ` / ${expected}` : ""}`);
      e.onProgress({ phase: type, loaded: users.length, total: expected, page });
      const data = await runQuery(query, { userId, page }, options);
      users.push(...data.Page[type]);
      // pageInfo.total is used as the expected count for progress. Without a login it leaves out
      // the same accounts the list does (private profiles, for example), so it can be lower than
      // AniList's sidebar.
      if (page === 1) {
        const hint = data.Page.pageInfo.total;
        if (Number.isFinite(hint) && hint >= users.length) apiTotal = hint;
        if (!expected) expected = apiTotal;
      }
      if (!data.Page.pageInfo.hasNextPage) break;
      page++;
      await e.sleep(e.interval, e.signal);
    }
    e.onProgress({ phase: type, loaded: users.length, total: users.length, page, done: true });
    users.apiTotal = apiTotal != null && apiTotal >= users.length ? apiTotal : users.length;
    return users;
  }

  // ---------- Comparing ----------

  const slim = (u) => ({ name: u.name, avatar: u.avatar?.large ?? u.avatar ?? "" });

  function compare(followers, following) {
    const followerIds = new Set(followers.map((u) => u.id));
    const followingIds = new Set(following.map((u) => u.id));
    const notBack = following.filter((u) => !followerIds.has(u.id)).map(slim);
    const fans = followers.filter((u) => !followingIds.has(u.id)).map(slim);
    return {
      counts: {
        followers: followers.length,
        following: following.length,
        mutual: following.length - notBack.length,
      },
      notBack,
      fans,
    };
  }

  // Counts that can be worked out without downloading anything, from AniList's own totals.
  function countsFromTotals(totals) {
    if (totals?.following == null || totals?.followers == null || totals?.mutual == null) return null;
    return {
      notBack: Math.max(0, totals.following - totals.mutual),
      fans: Math.max(0, totals.followers - totals.mutual),
    };
  }

  // ---------- Saved results ----------

  const memoryCache = new Map();
  const cacheKey = (username) => username.trim().toLowerCase();

  // Saved results are valid for up to CACHE_DAYS. If counts are given (the userscript reads them
  // from AniList's sidebar), they also have to match the sidebar counts at download time.
  // The API leaves out some accounts that the sidebar still counts (deleted or banned ones, for
  // example), so the sidebar counts are saved separately from the downloaded list lengths.
  function readCache(username, counts, options) {
    const e = env(options);
    const key = cacheKey(username);
    let entry = memoryCache.get(key);
    if (!entry && e.storage) {
      try {
        entry = JSON.parse(e.storage.getItem(CACHE_PREFIX + key) || "null");
      } catch {
        entry = null;
      }
    }
    if (!entry || !entry.counts || !Array.isArray(entry.notBack) || !Array.isArray(entry.fans)) return null;
    if (e.now() - entry.time > CACHE_DAYS * 86400000) return null;
    const saved = entry.anilistCounts || entry.counts;
    if (counts && counts.followers != null && counts.following != null &&
        (counts.followers !== saved.followers || counts.following !== saved.following)) {
      return null;
    }
    return entry;
  }

  function writeCache(username, entry, options) {
    const e = env(options);
    const key = cacheKey(username);
    memoryCache.set(key, entry);
    if (!e.storage) return;
    try {
      e.storage.setItem(CACHE_PREFIX + key, JSON.stringify(entry));
    } catch {
      // Storage full or blocked: results still work for this visit.
    }
  }

  function clearCache(username, options) {
    const e = env(options);
    const key = cacheKey(username);
    memoryCache.delete(key);
    try {
      e.storage?.removeItem(CACHE_PREFIX + key);
    } catch {}
  }

  // ---------- Loading ----------

  const inFlight = new Map();

  function isLoading(username) {
    return inFlight.has(cacheKey(username));
  }

  /*
   * Returns { time, user, counts: { followers, following, mutual }, notBack: [...], fans: [...] }.
   * One download covers both lists. Calling again while a download for the same user is
   * running joins it instead of starting another.
   * options.totals: expected { followers, following } counts, if known (for progress and cache checks).
   * options.force: ignore saved results.
   */
  function load(username, options = {}) {
    const key = cacheKey(username);
    if (!key) return Promise.reject(new Error("Enter an AniList username."));
    const totals = options.totals || {};
    if (!options.force) {
      const cached = readCache(username, totals, options);
      if (cached) return Promise.resolve({ ...cached, fromCache: true });
    }
    if (inFlight.has(key)) return inFlight.get(key);

    const e = env(options);
    const promise = (async () => {
      e.onStatus("Looking up user...");
      e.onProgress({ phase: "user" });
      const user = await getUser(username.trim(), options);
      await e.sleep(e.interval, e.signal);
      const followers = await getConnections(user.id, "followers", totals.followers, options);
      await e.sleep(e.interval, e.signal);
      const following = await getConnections(user.id, "following", totals.following, options);

      const entry = { time: e.now(), user, ...compare(followers, following) };
      // AniList's own totals: from the sidebar when the userscript passes them, otherwise from the API.
      entry.anilistCounts = totals.followers != null && totals.following != null
        ? { followers: totals.followers, following: totals.following }
        : { followers: followers.apiTotal, following: following.apiTotal };
      writeCache(username, entry, options);
      if (user.name && cacheKey(user.name) !== key) writeCache(user.name, entry, options);
      return entry;
    })().finally(() => inFlight.delete(key));

    inFlight.set(key, promise);
    return promise;
  }

  // ---------- Formatting helpers ----------

  // Number of API requests a full check needs: one user lookup plus one per page of each list.
  function requestCount(followers, following) {
    return 1 + Math.max(1, Math.ceil((followers || 0) / PER_PAGE)) + Math.max(1, Math.ceil((following || 0) / PER_PAGE));
  }

  function estimateSeconds(followers, following) {
    return Math.round((requestCount(followers, following) * REQUEST_INTERVAL_MS) / 1000);
  }

  function formatDuration(seconds) {
    seconds = Math.max(0, Math.round(seconds));
    if (seconds < 90) return `${seconds} second${seconds === 1 ? "" : "s"}`;
    const minutes = Math.round(seconds / 60);
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }

  function formatAge(time, now = Date.now()) {
    const minutes = Math.round((now - time) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
    const days = Math.round(minutes / 1440);
    return `${days} day${days === 1 ? "" : "s"} ago`;
  }

  const profileUrl = (name) => `https://anilist.co/user/${encodeURIComponent(name)}/`;

  return {
    VERSION,
    API_URL,
    REQUEST_INTERVAL_MS,
    PER_PAGE,
    CACHE_DAYS,
    CACHE_PREFIX,
    runQuery,
    getUser,
    getConnections,
    compare,
    countsFromTotals,
    readCache,
    writeCache,
    clearCache,
    isLoading,
    load,
    requestCount,
    estimateSeconds,
    formatDuration,
    formatAge,
    profileUrl,
    sleep: defaultSleep,
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = MutualCheckerCore;
