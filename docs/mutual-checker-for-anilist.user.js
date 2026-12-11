// ==UserScript==
// @name         Mutual Checker for AniList (Social Tab)
// @namespace    anilist-mutual-checker
// @version      2.4.0
// @description  Adds "Not Following Back" and "Fans" to the Social tab of AniList profiles. Not affiliated with AniList.
// @homepageURL  https://joeytheduck1.github.io/AniList-Mutual-Checker/
// @supportURL   https://github.com/Joeytheduck1/AniList-Mutual-Checker/issues
// @updateURL    https://joeytheduck1.github.io/AniList-Mutual-Checker/mutual-checker-for-anilist.user.js
// @downloadURL  https://joeytheduck1.github.io/AniList-Mutual-Checker/mutual-checker-for-anilist.user.js
// @require      https://joeytheduck1.github.io/AniList-Mutual-Checker/mutual-checker-core.js?v=2.4.0
// @match        https://anilist.co/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/*
 * The download, compare and save logic lives in mutual-checker-core.js, shared with the
 * website. When the core changes, bump @version above and the ?v= on @require together,
 * so userscript managers fetch the new core.
 */

(function () {
  "use strict";

  /* global MutualCheckerCore */
  const Core = MutualCheckerCore;

  // ---------- Settings ----------

  const ITEMS = [
    {
      key: "notBack",
      label: "Not Following Back",
      fromCounts: (c) => c.following - c.mutual,
      empty: "Everyone you follow, follows you back.",
    },
    {
      key: "fans",
      label: "Fans",
      fromCounts: (c) => c.followers - c.mutual,
      empty: "You follow back everyone who follows you.",
    },
  ];

  // ---------- Loading (download, compare and saved results come from the shared core) ----------

  const readCache = (username, counts) => Core.readCache(username, counts);

  // Progress goes to whichever results view is currently on screen,
  // so re-clicking an item mid-load doesn't freeze the status text.
  let lastProgress = "Loading...";
  function reportStatus(text) {
    lastProgress = text;
    const status = document.querySelector(".user-social.mc-mode .mc-view .mc-bar.loading .mc-status");
    if (status) status.textContent = text;
  }

  // Saved results stay valid as long as AniList's Followers/Following counts haven't
  // changed since they were downloaded (checked against the sidebar), for up to 7 days.
  function loadData(username, force, totals) {
    return Core.load(username, { force, totals, onStatus: reportStatus });
  }

  // ---------- Page helpers ----------

  function socialUsername() {
    const m = location.pathname.match(/^\/user\/([^/]+)\/social/);
    return m ? decodeURIComponent(m[1]) : null;
  }

  const labelOf = (span) => (span.firstChild?.textContent || "").trim();

  function readCounts(group) {
    const counts = {};
    for (const span of group.querySelectorAll(":scope > span:not(.mc-item)")) {
      const n = Number((span.querySelector("span")?.textContent || "").replace(/[^\d]/g, ""));
      const label = labelOf(span);
      if (label === "Following") counts.following = n;
      else if (label === "Followers") counts.followers = n;
      else if (label.startsWith("Mutual")) counts.mutual = n;
    }
    return counts;
  }

  // AniList's styles are scoped with data-v-* attributes, so the script copies real
  // elements from the page as templates. They're captured whenever a follow list is visible.
  const templates = { userFollow: null, wrap: null, card: null };

  function captureTemplates() {
    const userFollow = [...document.querySelectorAll(".user-social .user-follow")]
      .find((el) => !el.closest(".mc-view"));
    if (!userFollow) return;
    const wrap = userFollow.querySelector(":scope > .wrap");
    const card = wrap?.querySelector(".follow-card");
    if (!templates.userFollow) templates.userFollow = userFollow.cloneNode(false);
    if (wrap && !templates.wrap) templates.wrap = wrap.cloneNode(false);
    if (card && !templates.card) {
      const c = card.cloneNode(true);
      c.querySelector(".unfollow")?.remove();
      templates.card = c;
    }
  }

  function makeCard(user) {
    const href = `/user/${encodeURIComponent(user.name)}/`;
    if (templates.card) {
      const card = templates.card.cloneNode(true);
      const avatar = card.querySelector(".avatar");
      const link = card.querySelector("a.name");
      if (avatar) {
        avatar.style.backgroundImage = user.avatar ? `url("${user.avatar}")` : "";
        avatar.setAttribute("data-src", user.avatar);
      }
      if (link) {
        link.href = href;
        link.textContent = user.name;
      }
      return card;
    }
    // Fallback if no AniList card was available to copy.
    const card = document.createElement("div");
    card.className = "follow-card mc-fallback-card";
    const avatar = document.createElement("div");
    avatar.className = "avatar";
    if (user.avatar) avatar.style.backgroundImage = `url("${user.avatar}")`;
    const link = document.createElement("a");
    link.className = "name";
    link.href = href;
    link.textContent = user.name;
    avatar.append(link);
    card.append(avatar);
    return card;
  }

  // ---------- State ----------

  const state = {
    activeKey: null,     // which of our items is showing
    savedActive: null,   // AniList's item that was active before we took over
    renderToken: 0,
  };

  // ---------- Styles ----------

  const style = document.createElement("style");
  style.textContent = `
    .user-social.mc-mode > :not(.filters):not(.mc-view) { display: none !important; }
    .user-social:not(.mc-mode) > .mc-view { display: none; }
    .mc-view .mc-bar {
      display: flex; justify-content: space-between; align-items: center;
      margin-bottom: 14px; font-size: 1.3rem; color: rgb(var(--color-text-lighter));
    }
    .mc-view .mc-bar.error { color: rgb(var(--color-red, 232 93 117)); }
    .mc-view .mc-refresh {
      cursor: pointer; color: rgb(var(--color-blue)); background: none; border: 0;
      font: inherit; padding: 0;
    }
    .mc-view .mc-refresh[disabled] { opacity: .5; cursor: default; }
    .mc-view .mc-empty { color: rgb(var(--color-text-lighter)); font-size: 1.4rem; padding: 20px 0; }
    .mc-view .mc-fallback-wrap {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(85px, 1fr)); gap: 15px;
    }
    .mc-view .mc-fallback-card .avatar {
      position: relative; padding-top: 100%; border-radius: 4px;
      background-size: cover; background-position: center;
    }
    .mc-view .mc-fallback-card .name {
      position: absolute; left: 0; right: 0; bottom: 0; padding: 6px;
      background: rgba(0,0,0,.6); color: #fff; font-size: 1.2rem;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
  `;
  document.head.append(style);

  // ---------- Sidebar items ----------

  // AniList is server-rendered and then "hydrated" by Vue, which matches its items to the
  // page by position. If our items are added before that, Vue mistakes them for Forum
  // Threads / Forum Comments. So wait until Vue has taken over the Social section.
  const scriptStart = Date.now();
  function vueReady(social) {
    if (social.__vue__) return true;
    // Fallback in case the page's Vue markers aren't visible to the script.
    return !document.querySelector("[data-server-rendered]") && Date.now() - scriptStart > 4000;
  }

  const nativeGroup = () =>
    document.querySelector(".user-social .filters > .filter-group:not(.mc-group)");
  const ourGroup = () => document.querySelector(".user-social .filters > .mc-group");

  // Our items should only ever contain their label and our count.
  function itemsCorrupted(group) {
    return [...group.querySelectorAll(".mc-item")].some((el) =>
      [...el.childNodes].some((n) => !(n.nodeType === 3 || n.classList?.contains("mc-count")))
      || el.querySelectorAll(".mc-count").length !== 1
    );
  }

  // Listeners are attached once per AniList sidebar element.
  const boundGroups = new WeakSet();

  function inject() {
    const username = socialUsername();
    if (!username) return;

    const social = document.querySelector(".user-social");
    const group = nativeGroup();
    if (!social || !group || !vueReady(social)) return;

    captureTemplates();

    let mine = ourGroup();
    if (mine && itemsCorrupted(mine)) {
      deactivate(null);
      mine.remove();
      mine = null;
      console.warn("[Mutual Checker] Rebuilt the sidebar section after AniList re-rendered it.");
    }

    // Our items live in their own section *after* AniList's, never inside it.
    // AniList's code only manages its own elements, so it can't mix the two up.
    if (!mine) {
      const anchor = group.querySelector(":scope > span");
      const header = group.querySelector(":scope > .group-header");
      if (!anchor) return;

      mine = group.cloneNode(false); // same classes and data-v-* attribute as AniList's section
      mine.classList.add("mc-group");
      if (header) {
        const h = header.cloneNode(false);
        h.textContent = "Mutual Checker";
        mine.append(h);
      }
      for (const item of ITEMS) {
        const el = anchor.cloneNode(false); // keeps AniList's data-v-* attribute
        el.className = "mc-item";
        el.dataset.mcKey = item.key;
        const count = document.createElement("span");
        count.className = "mc-count";
        el.append(document.createTextNode(item.label), count);
        mine.append(el);
      }
      mine.addEventListener("click", (event) => {
        const span = event.target.closest(".mc-item");
        if (span) activate(span.dataset.mcKey);
      });
      group.parentElement.append(mine);

      state.activeKey = null;
      state.savedActive = null;
    }

    // Leaving our view when an AniList item is clicked (capture phase, before Vue reacts).
    if (!boundGroups.has(group)) {
      boundGroups.add(group);
      group.addEventListener("click", (event) => {
        const span = [...group.children].find((c) => c.tagName === "SPAN" && c.contains(event.target));
        if (span) deactivate(span);
      }, true);
    }

    // AniList may reuse the same sidebar when moving to another user's Social tab.
    if (mine.dataset.mcUser !== username) {
      if (mine.dataset.mcUser) deactivate(null);
      mine.dataset.mcUser = username;
    }

    updateCounts(username);
  }

  function updateCounts(username) {
    const group = nativeGroup();
    const mine = ourGroup();
    if (!group || !mine) return;
    const counts = readCounts(group);
    const cached = readCache(username, counts);
    for (const item of ITEMS) {
      const countEl = mine.querySelector(`.mc-item[data-mc-key="${item.key}"] .mc-count`);
      if (!countEl) continue;
      let n = cached ? cached[item.key].length : null;
      if (n === null && counts.following != null && counts.followers != null && counts.mutual != null) {
        n = Math.max(0, item.fromCounts(counts));
      }
      const text = n === null ? "" : ` (${n})`;
      if (countEl.textContent !== text) countEl.textContent = text;
    }
  }

  function activate(key) {
    const social = document.querySelector(".user-social");
    const group = nativeGroup();
    const mine = ourGroup();
    if (!social || !group || !mine) return;

    if (!social.classList.contains("mc-mode")) {
      state.savedActive = group.querySelector(":scope > span.active");
      state.savedActive?.classList.remove("active");
      social.classList.add("mc-mode");
    }
    for (const el of mine.querySelectorAll(".mc-item")) {
      el.classList.toggle("active", el.dataset.mcKey === key);
    }
    state.activeKey = key;

    let view = social.querySelector(":scope > .mc-view");
    if (!view) {
      view = document.createElement("div");
      view.className = "mc-view";
      social.append(view);
    }
    render(view, key, false);
  }

  function deactivate(clickedSpan) {
    const social = document.querySelector(".user-social");
    if (!social?.classList.contains("mc-mode")) return;
    social.classList.remove("mc-mode");
    for (const el of social.querySelectorAll(".mc-item")) el.classList.remove("active");
    // Vue won't re-render if the same item is clicked again, so put its highlight back.
    if (clickedSpan && clickedSpan === state.savedActive) clickedSpan.classList.add("active");
    state.savedActive = null;
    state.activeKey = null;
    state.renderToken++;
  }

  // ---------- Results view ----------

  async function render(view, key, force) {
    const username = socialUsername();
    if (!username) return;
    const item = ITEMS.find((i) => i.key === key);
    const token = ++state.renderToken;

    const bar = document.createElement("div");
    bar.className = "mc-bar loading";
    const status = document.createElement("span");
    status.className = "mc-status";
    const refresh = document.createElement("button");
    refresh.className = "mc-refresh";
    refresh.textContent = "Refresh";
    refresh.hidden = true; // only shown once there are results to refresh
    refresh.addEventListener("click", () => render(view, key, true));
    bar.append(status, refresh);
    view.replaceChildren(bar);

    const group = nativeGroup();
    const totals = group ? readCounts(group) : {};
    const joining = Core.isLoading(username);
    const willDownload = force || !readCache(username, totals);

    // If AniList's own counts already say this list is empty, there's nothing to download.
    const countsKnown = totals.following != null && totals.followers != null && totals.mutual != null;
    if (!force && willDownload && !joining && countsKnown && item.fromCounts(totals) === 0) {
      bar.classList.remove("loading");
      status.textContent = "Worked out from AniList's counts";
      refresh.textContent = "Check anyway";
      refresh.hidden = false;
      const empty = document.createElement("div");
      empty.className = "mc-empty";
      empty.textContent = item.empty;
      view.append(empty);
      return;
    }

    status.textContent = joining ? lastProgress : "Loading...";
    if (willDownload) {
      const seconds = Core.estimateSeconds(totals.followers, totals.following);
      const time = Core.formatDuration(seconds);
      const hint = document.createElement("div");
      hint.className = "mc-empty mc-hint";
      hint.textContent = joining
        ? "Still loading. Both lists come from the same download, so this will be ready at the same time."
        : seconds > 10
          ? `This takes about ${time} because of AniList's rate limit. Results are saved, so it only downloads again when your Followers or Following count changes.`
          : "";
      view.append(hint);
    }

    try {
      const data = await loadData(username, force, totals);
      if (token !== state.renderToken) return;

      view.querySelector(".mc-hint")?.remove();
      bar.classList.remove("loading");
      const users = data[key];
      status.textContent = `Updated ${Core.formatAge(data.time)}`;

      updateCounts(username);

      if (!users.length) {
        const empty = document.createElement("div");
        empty.className = "mc-empty";
        empty.textContent = item.empty;
        view.append(empty);
        return;
      }

      const outer = templates.userFollow ? templates.userFollow.cloneNode(false) : document.createElement("div");
      const wrap = templates.wrap ? templates.wrap.cloneNode(false) : document.createElement("div");
      if (!templates.userFollow) outer.className = "user-follow";
      if (!templates.wrap) wrap.className = "wrap mc-fallback-wrap";
      for (const user of users) wrap.append(makeCard(user));
      outer.append(wrap);
      view.append(outer);
    } catch (error) {
      if (token !== state.renderToken) return;
      view.querySelector(".mc-hint")?.remove();
      bar.classList.remove("loading");
      bar.classList.add("error");
      status.textContent = error.message || "Something went wrong.";
      refresh.textContent = "Try again";
    } finally {
      if (token === state.renderToken) refresh.hidden = false;
    }
  }

  // ---------- Watch for AniList's page changes (it's a single-page app) ----------

  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      inject();
    });
  }).observe(document.body, { childList: true, subtree: true });

  // Also check periodically, in case Vue finishes taking over without changing the page.
  setInterval(inject, 1000);
  inject();
})();
