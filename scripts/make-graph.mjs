import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const username = process.env.GH_USER || "AmoghNikumb";
const outputPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../assets/github-graph.svg",
);
const colors = ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"];
const darkEmpty = "#2d333b";
const columns = 53;
const rows = 7;
const cellSize = 11;
const pitch = 14;
const graphTop = 52;
const width = columns * pitch;
const height = graphTop + rows * pitch;

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function contributionLevel(level) {
  return {
    NONE: 0,
    FIRST_QUARTILE: 1,
    SECOND_QUARTILE: 2,
    THIRD_QUARTILE: 3,
    FOURTH_QUARTILE: 4,
  }[level] ?? 0;
}

function sampleData() {
  const today = new Date();
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - 364);
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const days = [];

  for (let i = 0; i < columns * rows; i += 1) {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + i);
    const value = (i * 17 + Math.floor(i / 9) * 11) % 23;
    const level = date > today
      ? 0
      : value < 9 ? 0 : value < 13 ? 1 : value < 17 ? 2 : value < 20 ? 3 : 4;
    days.push({
      date: isoDate(date),
      contributionCount: level === 0 ? 0 : (level * 2 + (i % 3)),
      contributionLevel: level,
    });
  }

  const totalContributions = days.reduce((sum, day) => sum + day.contributionCount, 0);
  return { days, totalContributions };
}

function getToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;

  try {
    return execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    throw new Error(
      "No GitHub token found. Set GITHUB_TOKEN or run `gh auth login` first.",
    );
  }
}

async function fetchContributions() {
  const token = getToken();
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 1);
  const query = `
    query($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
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
    }
  `;

  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "github-contribution-graph",
    },
    body: JSON.stringify({
      query,
      variables: { login: username, from: from.toISOString(), to: to.toISOString() },
    }),
  });

  if (!response.ok) {
    throw new Error(`GitHub GraphQL API request failed (${response.status} ${response.statusText}).`);
  }

  const result = await response.json();
  if (result.errors?.length) {
    throw new Error(
      `GitHub GraphQL API returned an error: ${result.errors.map((error) => error.message).join("; ")}`,
    );
  }

  const calendar = result.data?.user?.contributionsCollection?.contributionCalendar;
  if (!calendar) {
    throw new Error(`No contribution calendar was returned for GitHub user "${username}".`);
  }

  return {
    days: calendar.weeks.flatMap((week) =>
      week.contributionDays.map((day) => ({
        ...day,
        contributionLevel: contributionLevel(day.contributionLevel),
      })),
    ),
    totalContributions: calendar.totalContributions,
  };
}

function currentStreak(days) {
  const countsByDate = new Map(days.map((day) => [day.date, day.contributionCount]));
  const cursor = new Date();
  cursor.setUTCHours(0, 0, 0, 0);

  if ((countsByDate.get(isoDate(cursor)) || 0) === 0) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  let streak = 0;
  while ((countsByDate.get(isoDate(cursor)) || 0) > 0) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function createSvg({ days, totalContributions }) {
  const streak = currentStreak(days);
  const cells = Array.from({ length: columns * rows }, (_, i) => {
    const column = Math.floor(i / rows);
    const row = i % rows;
    const day = days[i] || { date: "", contributionCount: 0, contributionLevel: 0 };
    const level = Math.max(0, Math.min(4, day.contributionLevel));
    const delay = (column + row * 1.6) * 22;

    return `  <rect class="day" x="${column * pitch}" y="${graphTop + row * pitch}" width="${cellSize}" height="${cellSize}" rx="2" fill="${colors[level]}" style="--cell-color:${colors[level]};animation-delay:${delay}ms"><title>${escapeXml(day.date)}: ${day.contributionCount} contributions</title></rect>`;
  }).join("\n");
  const streakText = streak > 0
    ? `  <text class="streak" x="${width}" y="22" text-anchor="end">${streak} day${streak === 1 ? "" : "s"} current streak</text>\n`
    : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title description">
  <title id="title">${escapeXml(username)}'s GitHub contribution graph</title>
  <desc id="description">${totalContributions} contributions in the last year${streak > 0 ? `, with a ${streak}-day current streak` : ""}.</desc>
  <style>
    text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; fill: #24292f; }
    .total { font-size: 22px; font-weight: 700; }
    .label, .streak { font-size: 13px; }
    .day { transform-box: fill-box; transform-origin: center; animation: drop-in 900ms cubic-bezier(.2,.8,.2,1) backwards; }
    @keyframes drop-in {
      from { transform: scale(.2); fill: #40c463; }
      72% { transform: scale(1.15); }
      to { transform: scale(1); fill: var(--cell-color); }
    }
    @media (prefers-color-scheme: dark) {
      text { fill: #f0f6fc; }
      .day[fill="#ebedf0"] { fill: ${darkEmpty}; --cell-color: ${darkEmpty}; }
    }
    @media (prefers-reduced-motion: reduce) {
      .day { animation: none; }
    }
  </style>
  <text class="total" x="0" y="23">${totalContributions.toLocaleString("en-US")}</text>
  <text class="label" x="0" y="42">contributions in the last year</text>
${streakText}  <g aria-hidden="true">
${cells}
  </g>
</svg>
`;
}

const data = process.argv.includes("--sample") ? sampleData() : await fetchContributions();
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, createSvg(data), "utf8");
console.log(`Wrote ${outputPath}`);
