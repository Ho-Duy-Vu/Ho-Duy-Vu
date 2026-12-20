import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'config.json');
const DATA_DIR = path.join(__dirname, 'data');
const OUTPUT_PATH = path.join(DATA_DIR, 'github.json');

const QUERY = `
query($login: String!) {
  user(login: $login) {
    login
    followers {
      totalCount
    }
    pullRequests {
      totalCount
    }
    issues {
      totalCount
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
    }
    repositories(
      first: 100
      ownerAffiliations: OWNER
      isFork: false
      privacy: PUBLIC
      orderBy: { field: UPDATED_AT, direction: DESC }
    ) {
      totalCount
      nodes {
        name
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
  }
}
`;

function computeStreaks(weeks) {
  const days = weeks
    .flatMap((week) => week.contributionDays || [])
    .filter((d) => d && d.date)
    .sort((a, b) => a.date.localeCompare(b.date));

  let longestCount = 0;
  let longestStart = null;
  let longestEnd = null;
  let longestDates = [];

  let runCount = 0;
  let runStart = null;
  let runDates = [];

  for (const day of days) {
    if (day.contributionCount > 0) {
      if (runCount === 0) runStart = day.date;
      runCount += 1;
      runDates.push(day.date);
      if (runCount > longestCount) {
        longestCount = runCount;
        longestStart = runStart;
        longestEnd = day.date;
        longestDates = [...runDates];
      }
    } else {
      runCount = 0;
      runStart = null;
      runDates = [];
    }
  }

  let currentCount = 0;
  let currentStart = null;
  let currentEnd = null;

  if (days.length > 0) {
    let idx = days.length - 1;
    // Allow today to be 0 if yesterday had contributions
    if (days[idx].contributionCount === 0 && idx > 0 && days[idx - 1].contributionCount > 0) {
      idx -= 1;
    }
    if (days[idx].contributionCount > 0) {
      currentEnd = days[idx].date;
      while (idx >= 0 && days[idx].contributionCount > 0) {
        currentStart = days[idx].date;
        currentCount += 1;
        idx -= 1;
      }
    }
  }

  return {
    currentStreak: {
      days: currentCount,
      startDate: currentStart,
      endDate: currentEnd
    },
    longestStreak: {
      days: longestCount,
      startDate: longestStart,
      endDate: longestEnd,
      dates: longestDates
    }
  };
}

function normalizeLanguages(repos) {
  const totals = new Map();
  for (const repo of repos) {
    const edges = repo.languages?.edges || [];
    for (const edge of edges) {
      const name = edge?.node?.name;
      const size = edge?.size || 0;
      if (!name || size <= 0) continue;
      totals.set(name, (totals.get(name) || 0) + size);
    }
  }

  const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  const grandTotal = sorted.reduce((acc, [, size]) => acc + size, 0);
  if (grandTotal <= 0) return [];

  const top = sorted.slice(0, 5);
  const restSize = sorted.slice(5).reduce((acc, [, size]) => acc + size, 0);
  const buckets = [...top];
  if (restSize > 0) {
    buckets.push(['Other', restSize]);
  }

  const raw = buckets.map(([name, size]) => {
    const exact = (size / grandTotal) * 100;
    return {
      name,
      bytes: size,
      percent: Math.floor(exact),
      remainder: exact - Math.floor(exact)
    };
  });

  let remaining = 100 - raw.reduce((acc, item) => acc + item.percent, 0);
  const byRemainder = [...raw].sort((a, b) => b.remainder - a.remainder);
  let i = 0;
  while (remaining > 0 && byRemainder.length > 0) {
    byRemainder[i % byRemainder.length].percent += 1;
    remaining -= 1;
    i += 1;
  }

  return raw
    .filter((item) => item.percent > 0)
    .map(({ name, bytes, percent }) => ({ name, bytes, percent }));
}

async function main() {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) {
    console.log('No GITHUB_TOKEN set; skipping GitHub API fetch (render will use labeled sample data).');
    return;
  }

  const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'ho-duy-vu-profile-generator'
    },
    body: JSON.stringify({
      query: QUERY,
      variables: { login: config.username }
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`GitHub GraphQL API returned ${response.status}: ${body.slice(0, 400)}`);
  }

  const payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(payload.errors)}`);
  }

  const user = payload.data?.user;
  if (!user) {
    throw new Error(`User "${config.username}" not found via GitHub GraphQL API.`);
  }

  const repos = user.repositories?.nodes || [];
  const totalStars = repos.reduce((sum, repo) => sum + (repo.stargazerCount || 0), 0);
  const weeks = user.contributionsCollection?.contributionCalendar?.weeks || [];
  const streaks = computeStreaks(weeks);
  const languages = normalizeLanguages(repos);

  const result = {
    isSample: false,
    fetchedAt: new Date().toISOString(),
    username: user.login,
    stats: {
      commits: user.contributionsCollection?.totalCommitContributions || 0,
      prs: user.pullRequests?.totalCount || 0,
      issues: user.issues?.totalCount || 0,
      stars: totalStars,
      repos: user.repositories?.totalCount || 0,
      followers: user.followers?.totalCount || 0
    },
    languages,
    calendar: {
      totalContributions: user.contributionsCollection?.contributionCalendar?.totalContributions || 0,
      weeks: weeks.map((w) => ({
        contributionDays: (w.contributionDays || []).map((d) => ({
          date: d.date,
          contributionCount: d.contributionCount
        }))
      }))
    },
    ...streaks
  };

  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(OUTPUT_PATH, JSON.stringify(result, null, 2) + '\n', 'utf8');
  console.log(`Saved GitHub public profile data to ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
