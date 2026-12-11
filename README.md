# Mutual Checker for AniList

See who doesn't follow you back on AniList, and who you don't follow back.

**[Open Mutual Checker for AniList](https://joeytheduck1.github.io/AniList-Mutual-Checker/)**, no install or login needed.

> **Not affiliated with AniList.** Mutual Checker for AniList is a fan-made tool. It only reads public follower data through the AniList API.

AniList's Social tab shows Following, Followers and Mutual Followers, but not the one-sided lists. This tool fills that gap:

- **Not Following Back**: people you follow who don't follow you back
- **Fans**: people who follow you that you don't follow back

## How to use it

1. Enter an AniList username. The profile must be **public**.
2. Click **Check**. Both lists are downloaded, with progress and a time estimate.
3. Switch between **Not Following Back** and **Fans**, and filter by name.

Results save in your browser for 7 days, so coming back is instant. **Refresh** downloads both lists again.
You can share a link like `https://joeytheduck1.github.io/AniList-Mutual-Checker/?user=NAME` to check a user straight away.

### Why the first check takes a while

AniList currently allows about 30 API requests a minute, so the tool waits 2.1 seconds between requests.
Each request gets 50 users, so an account with 600 followers and 600 following takes about a minute.

## Userscript (Social tab)

If you use AniList a lot, the userscript adds a **Mutual Checker** section to the Social tab of any profile,
under AniList's own Social section, with the same two lists shown as AniList-style user cards.

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. Open **[the userscript](https://joeytheduck1.github.io/AniList-Mutual-Checker/mutual-checker-for-anilist.user.js)** and click Install.
3. Go to any profile's Social tab on AniList.

The counts appear straight away, worked out from AniList's own numbers. Nothing downloads until you click an item.

## Privacy

Everything runs in your browser. The site and the userscript only talk to the public AniList API
(`graphql.anilist.co`), and results are stored only in your browser's local storage. There's no server and no login.

## For developers

| File | What it is |
| --- | --- |
| `docs/index.html` | The website (served by GitHub Pages from the `docs` folder) |
| `docs/mutual-checker-core.js` | Shared core: API requests, rate limiting, comparing the lists, saved results |
| `docs/mutual-checker-for-anilist.user.js` | The Social-tab userscript, which loads the core with `@require` |
| `tests/` | Tests for the core, the website (Playwright) and the userscript (jsdom), against a fake API |

Fixes to downloading, comparing or saving go in the core, so they apply to both the website and the userscript.
When the core changes, bump the userscript's `@version` and the `?v=` on its `@require` line together,
so userscript managers pick up the new core.

Run the tests with `npm install` then `npm test`. The website test needs Playwright and is skipped without it.

## License

[GPL-3.0](LICENSE)
