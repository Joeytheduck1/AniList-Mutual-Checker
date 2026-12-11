// Runs the website in a real browser (Playwright) against a fake AniList API.
// Takes about 30 seconds because the site keeps the real 2.1 s gap between requests.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
let chromium = null;
try {
  ({ chromium } = require("playwright"));
} catch {
  // Playwright isn't a dependency (it needs its own browser download); this test is skipped without it.
}
const { createApi } = require("./mock-api.js");

const PAGE = "file://" + path.join(__dirname, "..", "docs", "index.html");

test("website checks a user, shows both lists and remembers the result", { timeout: 120000, skip: !chromium && "Playwright not installed" }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const api = createApi({ hidden: 18 }); // like Joey's profile: 18 accounts counted but not listed
    await page.route("https://graphql.anilist.co/**", async (route) => {
      const { status, json } = api.handle(JSON.parse(route.request().postData()));
      await route.fulfill({ status, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(json) });
    });
    await page.route("https://example.com/**", (route) => route.fulfill({ status: 404, body: "" }));

    await page.goto(PAGE);
    assert.ok(await page.isVisible("#intro"));
    await page.fill("#usernameInput", "tester");
    await page.click("#checkButton");

    await page.waitForSelector("#progressArea:not([hidden])");
    await page.waitForFunction(() => /Loading followers/.test(document.querySelector("#progressLabel").textContent));
    await page.waitForFunction(() => /left/.test(document.querySelector("#progressEstimate").textContent));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, "progress.png") });

    await page.waitForSelector("#results:not([hidden])", { timeout: 60000 });
    assert.strictEqual(await page.textContent("#statNotBack"), "2");
    assert.strictEqual(await page.textContent("#statFans"), "5");
    assert.strictEqual(await page.textContent("#statFollowing"), "138");
    assert.strictEqual(await page.textContent("#statFollowers"), "141");
    assert.strictEqual(await page.textContent("#statMutual"), "136");
    assert.strictEqual(await page.locator("#userList .user-card").count(), 2);
    assert.strictEqual(await page.getAttribute("#userList .user-card", "href"), "https://anilist.co/user/user0002/");
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, "results.png"), fullPage: true });

    // Gaps between requests are at least 2.1 s
    for (let i = 1; i < api.calls.length; i++) {
      assert.ok(api.calls[i].time - api.calls[i - 1].time >= 2050, `gap ${i} too short`);
    }

    await page.click("#tabFans");
    assert.strictEqual(await page.locator("#userList .user-card").count(), 5);
    await page.fill("#filterInput", "0126");
    assert.strictEqual(await page.locator("#userList .user-card").count(), 1);
    assert.ok(page.url().includes("?user=tester"));

    // Reload: saved results appear instantly with no new requests
    const before = api.calls.length;
    await page.reload();
    await page.waitForSelector("#results:not([hidden])");
    assert.strictEqual(await page.inputValue("#usernameInput"), "tester");
    assert.strictEqual(api.calls.length, before);

    // Unknown user shows an error
    await page.fill("#usernameInput", "nobody");
    await page.click("#checkButton");
    await page.waitForSelector("#errorBox:not([hidden])");
    assert.match(await page.textContent("#errorBox"), /private/);

    // Phone layout
    await page.setViewportSize({ width: 390, height: 844 });
    await page.fill("#usernameInput", "tester");
    await page.click("#checkButton");
    await page.waitForSelector("#results:not([hidden])");
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, "phone.png"), fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.strictEqual(overflow, false, "page scrolls sideways on a phone");

    assert.deepStrictEqual(errors, []);
  } finally {
    await browser.close();
  }
});
