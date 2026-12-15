// Reads public GitHub data into profile/data/github.json. Needs GITHUB_TOKEN.
import { readFile, writeFile, mkdir } from "node:fs/promises";

const dir = new URL("./", import.meta.url);
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log("No GITHUB_TOKEN set: skipping fetch, the cards will use sample data.");
  process.exit(0);
}
const { username } = JSON.parse(await readFile(new URL("config.json", dir), "utf8"));

const query = `query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      totalCommitContributions
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
    }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100) {
      totalCount
      nodes { name stargazerCount languages(first: 10) { edges { size node { name } } } }
    }
  }
}`;

const res = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-cards" },
  body: JSON.stringify({ query, variables: { login: username } }),
});
const json = await res.json();
if (!res.ok || json.errors || !json.data?.user) {
  console.error("GitHub API error:", res.status, JSON.stringify(json.errors ?? json));
  process.exit(1);
}
const u = json.data.user;
const languages = {};
for (const r of u.repositories.nodes)
  for (const e of r.languages.edges) languages[e.node.name] = (languages[e.node.name] ?? 0) + e.size;

const data = {
  fetchedAt: new Date().toISOString(),
  calendar: u.contributionsCollection.contributionCalendar.weeks.flatMap((w) =>
    w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount }))),
  totalContributions: u.contributionsCollection.contributionCalendar.totalContributions,
  commits: u.contributionsCollection.totalCommitContributions,
  prs: u.pullRequests.totalCount,
  issues: u.issues.totalCount,
  stars: u.repositories.nodes.reduce((s, r) => s + r.stargazerCount, 0),
  repos: u.repositories.totalCount,
  followers: u.followers.totalCount,
  languages,
};
await mkdir(new URL("data/", dir), { recursive: true });
await writeFile(new URL("data/github.json", dir), JSON.stringify(data, null, 2));
console.log(`Fetched ${data.calendar.length} days, ${data.repos} repos for ${username}.`);
