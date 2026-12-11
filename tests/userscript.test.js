// Runs the userscript (with the shared core) on a copy of the Social tab's markup in jsdom.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");
const { createApi } = require("./mock-api.js");

const docs = path.join(__dirname, "..", "docs");
const coreSrc = fs.readFileSync(path.join(docs, "mutual-checker-core.js"), "utf8");
const scriptSrc = fs.readFileSync(path.join(docs, "mutual-checker-for-anilist.user.js"), "utf8");

// Trimmed from the live Social tab (see the project summary for the structure).
const SOCIAL_HTML = `<!doctype html><html><head></head><body>
<div class="user-social" data-v-2b85a1b6>
  <div class="filters" data-v-2b85a1b6>
    <div class="filter-group" data-v-2b85a1b6>
      <div class="group-header" data-v-2b85a1b6>Social</div>
      <span class="active" data-v-2b85a1b6>Following<span data-v-2b85a1b6> (3)</span></span>
      <span data-v-2b85a1b6>Followers<span data-v-2b85a1b6> (4)</span></span>
      <span data-v-2b85a1b6>Mutual Followers<span data-v-2b85a1b6> (2)</span></span><!---->
      <span data-v-2b85a1b6>Forum Threads</span>
      <span data-v-2b85a1b6>Forum Comments</span>
      <span data-v-2b85a1b6>Messages</span><!---->
    </div>
  </div>
  <div class="user-follow" data-v-068bd7d0>
    <div class="wrap" data-v-068bd7d0>
      <div class="follow-card" data-v-4a3763ba>
        <div class="avatar" data-v-4a3763ba data-src="x.png" style="background-image:url(x.png)">
          <a class="name" href="/user/someone/" data-v-4a3763ba>someone</a>
        </div>
        <div class="unfollow" data-v-4a3763ba><svg></svg></div>
      </div>
    </div>
  </div>
</div>
</body></html>`;

const waitFor = async (fn, ms = 20000) => {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Timed out waiting");
};

test("userscript adds the Mutual Checker section and shows results", { timeout: 60000 }, async () => {
  const dom = new JSDOM(SOCIAL_HTML, {
    url: "https://anilist.co/user/Tester/social",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const doc = window.document;
  let stopTimers = () => {};
  try {
    const api = createApi({ following: [2, 3, 4], followers: [3, 4, 5, 6] });
    window.fetch = api.fetch;
    // Keep track of the userscript's timers so they can be stopped before the window closes.
    const intervals = [];
    const realSetInterval = window.setInterval.bind(window);
    window.setInterval = (...args) => { const id = realSetInterval(...args); intervals.push(id); return id; };
    stopTimers = () => intervals.forEach((id) => window.clearInterval(id));
    doc.querySelector(".user-social").__vue__ = {}; // Vue has taken over

    window.eval(coreSrc);
    window.eval(scriptSrc);

    const group = await waitFor(() => doc.querySelector(".filters > .mc-group"));
    assert.strictEqual(group.querySelector(".group-header").textContent, "Mutual Checker");
    // Counts come from the sidebar before anything is downloaded: 3 - 2 and 4 - 2
    const counts = [...group.querySelectorAll(".mc-item")].map((el) => el.textContent);
    assert.deepStrictEqual(counts, ["Not Following Back (1)", "Fans (2)"]);
    assert.strictEqual(api.calls.length, 0);
    // AniList's own group is untouched
    assert.strictEqual(doc.querySelectorAll(".filters > .filter-group:not(.mc-group) .mc-item").length, 0);

    group.querySelector('[data-mc-key="notBack"]').dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    assert.ok(doc.querySelector(".user-social").classList.contains("mc-mode"));
    const cards = await waitFor(() => {
      const found = doc.querySelectorAll(".mc-view .follow-card");
      return found.length ? found : null;
    });
    assert.strictEqual(cards.length, 1);
    assert.strictEqual(cards[0].querySelector("a.name").textContent, "user0002");
    assert.strictEqual(cards[0].querySelector(".unfollow"), null);
    assert.strictEqual(api.calls.length, 3); // user + one page each

    // Fans comes from the same download
    group.querySelector('[data-mc-key="fans"]').dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await waitFor(() => doc.querySelectorAll(".mc-view .follow-card").length === 2);
    assert.strictEqual(api.calls.length, 3);
    assert.ok(window.localStorage.getItem("mutualChecker:tester"));

    // Clicking AniList's own item switches back and restores its highlight
    const following = doc.querySelector(".filter-group:not(.mc-group) > span");
    following.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    assert.ok(!doc.querySelector(".user-social").classList.contains("mc-mode"));
    assert.ok(following.classList.contains("active"));
  } finally {
    stopTimers();
    window.requestAnimationFrame = () => 0; // page changes during teardown shouldn't re-run the script
    await new Promise((r) => setTimeout(r, 100));
    window.close();
  }
});
