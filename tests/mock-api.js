// A fake AniList API for tests. Users 1..N; "me" (id 1) follows and is followed by chosen ids.
"use strict";

function range(from, to) {
  const out = [];
  for (let i = from; i <= to; i++) out.push(i);
  return out;
}

function makeUser(id) {
  return { id, name: `user${String(id).padStart(4, "0")}`, avatar: { large: `https://example.com/a${id}.png` } };
}

// Default: following 2..121 (120), followers 4..126 (123). Not following back: 2,3. Fans: 122..126.
// hidden: extra accounts counted in pageInfo.total (like AniList's sidebar) but left out of the lists.
function createApi({ following = range(2, 121), followers = range(4, 126), username = "Tester", privateUser = false, hidden = 0 } = {}) {
  const calls = [];
  const lists = { following, followers };

  function handle(body) {
    const { query, variables } = body;
    calls.push({ query, variables, time: Date.now() });
    if (/User\(name/.test(query)) {
      if (privateUser || variables.name.toLowerCase() !== username.toLowerCase()) {
        return { status: 404, json: { data: { User: null }, errors: [{ message: "Not Found.", status: 404 }] } };
      }
      return { status: 200, json: { data: { User: { id: 1, name: username, avatar: { large: "https://example.com/me.png" }, siteUrl: `https://anilist.co/user/${username}` } } } };
    }
    const type = /followers\(/.test(query) ? "followers" : "following";
    const ids = lists[type];
    const page = variables.page;
    const slice = ids.slice((page - 1) * 50, page * 50);
    return {
      status: 200,
      json: { data: { Page: { pageInfo: { hasNextPage: page * 50 < ids.length, total: ids.length + hidden }, [type]: slice.map(makeUser) } } },
    };
  }

  async function fetch(url, init) {
    const { status, json } = handle(JSON.parse(init.body));
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: { get: () => null },
      json: async () => json,
    };
  }

  return { fetch, handle, calls };
}

module.exports = { createApi, range, makeUser };
