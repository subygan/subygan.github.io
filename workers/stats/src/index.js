// Tiny stats proxy for subygan.github.io/dashboard.
// Fetches public profiles server-side (no CORS there), keeps the result in KV
// for TTL_SECONDS, and serves the last good copy if an upstream breaks.
//
//   GET /all         -> { duolingo, monkeytype, github }
//   GET /duolingo
//   GET /monkeytype
//   GET /github

const UA = "subygan-stats/1.0";

const sources = {
  async duolingo(env) {
    const url = `https://www.duolingo.com/2017-06-30/users?username=${encodeURIComponent(env.DUOLINGO_USERNAME)}`;
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (!res.ok) throw new Error(`duolingo ${res.status}`);
    const u = (await res.json()).users?.[0];
    if (!u) throw new Error("duolingo: user not found");
    return {
      username: u.username,
      streak: u.streak,
      totalXp: u.totalXp,
      courses: (u.courses || []).map((c) => ({ title: c.title, xp: c.xp })),
      url: `https://www.duolingo.com/profile/${u.username}`,
    };
  },

  async monkeytype(env) {
    // Public profile endpoint is IP rate-limited, and Workers share egress IPs,
    // so it 429s from Cloudflare. With an ApeKey (secret) we use authed endpoints.
    if (env.MONKEYTYPE_APE_KEY) return monkeytypeAuthed(env);
    const url = `https://api.monkeytype.com/users/${encodeURIComponent(env.MONKEYTYPE_USERNAME)}/profile`;
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (!res.ok) throw new Error(`monkeytype ${res.status}`);
    const d = (await res.json()).data;
    const best = bestPerMode(d.personalBests?.time); // best WPM per 15/30/60/120s
    return {
      username: d.name,
      completedTests: d.typingStats?.completedTests,
      timeTypingSeconds: Math.round(d.typingStats?.timeTyping || 0),
      streak: d.streak,
      maxStreak: d.maxStreak,
      personalBests: best,
      url: `https://monkeytype.com/profile/${d.name}`,
    };
  },

  async github(env) {
    if (!env.GITHUB_TOKEN) throw new Error("github: GITHUB_TOKEN secret not set");
    const login = env.GITHUB_USERNAME;
    if (!login) throw new Error("github: GITHUB_USERNAME var not set");

    const overview = await githubGraphQL(
      env.GITHUB_TOKEN,
      `query($login: String!) {
        user(login: $login) {
          login
          url
          followers { totalCount }
          pullRequests(states: MERGED, first: 100, orderBy: { field: CREATED_AT, direction: DESC }) {
            totalCount
            nodes {
              repository {
                nameWithOwner
                url
                stargazerCount
                isPrivate
                isFork
                owner { login }
              }
            }
          }
          repositories(
            first: 100
            ownerAffiliations: OWNER
            privacy: PUBLIC
            isFork: false
            orderBy: { field: STARGAZERS, direction: DESC }
          ) {
            totalCount
            nodes {
              nameWithOwner
              url
              stargazerCount
              isPrivate
              isFork
              owner { login }
            }
          }
          contributionsCollection {
            contributionYears
            totalCommitContributions
            totalPullRequestContributions
            totalIssueContributions
            totalPullRequestReviewContributions
            restrictedContributionsCount
            contributionCalendar {
              totalContributions
              weeks {
                contributionDays {
                  date
                  contributionCount
                  contributionLevel
                }
              }
            }
          }
        }
      }`,
      { login }
    );

    const u = overview.user;
    if (!u) throw new Error("github: user not found");

    const cc = u.contributionsCollection;
    const years = (cc.contributionYears || []).filter((y) => Number.isInteger(y));

    // Fetch commit-contributed repos and yearly contribution totals across all years
    // in small chunks so we capture older high-star repos beyond the 1-year window.
    const yearChunks = [];
    for (let i = 0; i < years.length; i += 6) yearChunks.push(years.slice(i, i + 6));

    const yearlyResults = await Promise.all(
      yearChunks.map((chunk) => {
        const aliases = chunk
          .map(
            (y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") {
              contributionCalendar { totalContributions }
              commitContributionsByRepository(maxRepositories: 100) {
                contributions { totalCount }
                repository {
                  nameWithOwner
                  url
                  stargazerCount
                  isPrivate
                  isFork
                  owner { login }
                }
              }
            }`
          )
          .join("\n");
        return githubGraphQL(env.GITHUB_TOKEN, `query($login: String!) { user(login: $login) { ${aliases} } }`, { login });
      })
    );

    const loginLower = u.login.toLowerCase();
    const repoMap = new Map();
    const addRepo = (repo, commits = 0) => {
      if (!repo || repo.isPrivate || repo.isFork || !repo.nameWithOwner) return;
      const key = repo.nameWithOwner.toLowerCase();
      const existing = repoMap.get(key);
      if (existing) {
        existing.commits += commits;
        existing.stars = Math.max(existing.stars, repo.stargazerCount || 0);
      } else {
        repoMap.set(key, {
          name: repo.nameWithOwner,
          url: repo.url,
          stars: repo.stargazerCount || 0,
          commits,
          owned: (repo.owner?.login || "").toLowerCase() === loginLower,
        });
      }
    };

    let allTimeContributions = 0;
    for (const res of yearlyResults) {
      const userYears = res.user || {};
      for (const col of Object.values(userYears)) {
        if (!col) continue;
        allTimeContributions += col.contributionCalendar?.totalContributions || 0;
        for (const item of col.commitContributionsByRepository || []) {
          addRepo(item.repository, item.contributions?.totalCount || 0);
        }
      }
    }

    for (const pr of u.pullRequests?.nodes || []) {
      addRepo(pr?.repository, 0);
    }

    let ownedStars = 0;
    for (const repo of u.repositories?.nodes || []) {
      if (!repo || repo.isPrivate || repo.isFork) continue;
      ownedStars += repo.stargazerCount || 0;
      addRepo(repo, 0);
    }

    const repos = Array.from(repoMap.values());
    let contributedStars = 0;
    let externalStars = 0;
    let externalRepoCount = 0;
    for (const r of repos) {
      contributedStars += r.stars;
      if (!r.owned) {
        externalStars += r.stars;
        externalRepoCount += 1;
      }
    }

    const topRepos = repos
      .filter((r) => r.stars > 0)
      .sort((a, b) => b.stars - a.stars || b.commits - a.commits)
      .slice(0, 8);

    const weeks = (cc.contributionCalendar?.weeks || []).map((w) =>
      (w.contributionDays || []).map((d) => [d.date, d.contributionCount, LEVEL_MAP[d.contributionLevel] ?? 0])
    );
    const { currentStreak, longestStreak } = computeStreaks(weeks);

    return {
      username: u.login,
      url: u.url,
      totalContributions: cc.contributionCalendar?.totalContributions ?? 0,
      allTimeContributions: Math.max(allTimeContributions, cc.contributionCalendar?.totalContributions ?? 0),
      commitsYear: cc.totalCommitContributions ?? 0,
      prsYear: cc.totalPullRequestContributions ?? 0,
      prsMerged: u.pullRequests?.totalCount ?? 0,
      reviewsYear: cc.totalPullRequestReviewContributions ?? 0,
      followers: u.followers?.totalCount ?? 0,
      currentStreak,
      longestStreak,
      ownedStars,
      ownedRepoCount: u.repositories?.totalCount ?? 0,
      contributedStars,
      contributedRepoCount: repos.length,
      externalStars,
      externalRepoCount,
      topRepos,
      calendar: weeks,
    };
  },
};

const LEVEL_MAP = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

function computeStreaks(weeks) {
  const days = weeks.flat();
  let longestStreak = 0;
  let run = 0;
  for (const [, count] of days) {
    if (count > 0) {
      run += 1;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 0;
    }
  }
  // If today has 0 contributions so far, count the active streak ending yesterday.
  let idx = days.length - 1;
  if (idx >= 0 && days[idx][1] === 0) idx -= 1;
  let currentStreak = 0;
  while (idx >= 0 && days[idx][1] > 0) {
    currentStreak += 1;
    idx -= 1;
  }
  return { currentStreak, longestStreak };
}

async function githubGraphQL(token, query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      "User-Agent": UA,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`github ${res.status}`);
  const payload = await res.json();
  if (payload.errors?.length) throw new Error(`github gql: ${payload.errors[0].message}`);
  return payload.data;
}

function bestPerMode(byMode) {
  const best = {};
  for (const [mode, runs] of Object.entries(byMode || {})) {
    if (!runs?.length) continue;
    const top = runs.reduce((a, b) => (b.wpm > a.wpm ? b : a));
    best[mode] = { wpm: top.wpm, acc: top.acc };
  }
  return best;
}

async function monkeytypeAuthed(env) {
  const mt = async (path) => {
    const res = await fetch(`https://api.monkeytype.com${path}`, {
      headers: { "User-Agent": UA, Authorization: `ApeKey ${env.MONKEYTYPE_APE_KEY}` },
    });
    if (!res.ok) throw new Error(`monkeytype ${path} ${res.status}`);
    return (await res.json()).data;
  };
  const [stats, pbs, streak] = await Promise.all([
    mt("/users/stats"),
    mt("/users/personalBests?mode=time"),
    mt("/users/streak").catch(() => null), // optional
  ]);
  return {
    username: env.MONKEYTYPE_USERNAME,
    completedTests: stats?.completedTests,
    timeTypingSeconds: Math.round(stats?.timeTyping || 0),
    streak: streak?.length ?? null,
    maxStreak: streak?.maxLength ?? null,
    personalBests: bestPerMode(pbs),
    url: `https://monkeytype.com/profile/${env.MONKEYTYPE_USERNAME}`,
  };
}

// KV-backed cache: fresh -> return; stale -> refetch; refetch fails -> serve stale.
async function get(name, env, ctx) {
  const ttl = Number(env.TTL_SECONDS) * 1000;
  const cached = await env.STATS.get(name, "json");
  if (cached && Date.now() - cached.fetchedAt < ttl) return cached;
  try {
    const entry = { data: await sources[name](env), fetchedAt: Date.now() };
    ctx.waitUntil(env.STATS.put(name, JSON.stringify(entry)));
    return entry;
  } catch (err) {
    if (cached) return { ...cached, stale: true, error: String(err.message || err) };
    return { data: null, fetchedAt: null, error: String(err.message || err) };
  }
}

function corsHeaders(req, env) {
  const origin = req.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const h = { Vary: "Origin" };
  if (origin && allowed.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function isDegraded(payload, isAll) {
  const entries = isAll ? Object.values(payload) : [payload];
  return entries.some((e) => !e || e.data == null || e.stale);
}

export default {
  async fetch(req, env, ctx) {
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "GET" } });
    if (req.method !== "GET") return new Response("method not allowed", { status: 405, headers: cors });

    const path = new URL(req.url).pathname.replace(/^\/+|\/+$/g, "");
    let body;
    const isAll = path === "all";
    if (isAll) {
      const names = Object.keys(sources);
      const entries = await Promise.all(names.map((n) => get(n, env, ctx)));
      body = Object.fromEntries(names.map((n, i) => [n, entries[i]]));
    } else if (path in sources) {
      body = await get(path, env, ctx);
    } else {
      const routes = ["/all", ...Object.keys(sources).map((s) => `/${s}`)].join(", ");
      return new Response(`try ${routes}\n`, { status: 404, headers: cors });
    }

    const cacheControl = isDegraded(body, isAll)
      ? "no-store"
      : `public, max-age=${env.TTL_SECONDS}`;
    return Response.json(body, {
      headers: { ...cors, "Cache-Control": cacheControl },
    });
  },
};
