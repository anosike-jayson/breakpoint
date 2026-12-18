# Breakpoint

Breakpoint is a Jira app that finds gaps between a company's payment records and its provider's payout reports, then points to the release that likely caused them.

It is being built on Atlassian Forge for Codegeist 2026, in the Specialized Industries category.

## The problem

A payments company's own ledger and its provider's payout report often disagree. Finance finds the gap in a spreadsheet days later, and engineering can't tell which change caused it.

## How it works

1. Finance imports a ledger CSV and a payout CSV, or loads made-up sample data.
2. Breakpoint matches the transactions and groups the gaps by cause.
3. One click opens a Jira work item for a cause.
4. The work item shows the affected payments and the likely release.
5. When the work item is marked Done, newer payouts from the same provider and currency show whether the problem stopped.

People can also ask about gaps in Rovo, or from AI tools such as Claude Code through MCP.

## Try it

1. Install Breakpoint on your Jira site from the installation link, and approve the permissions it asks for.
2. Open any Jira space and click the **Breakpoint** tab. The first visit can take about 15 seconds.
3. Click **Load sample data**. Breakpoint compares 2,000 made-up payments and lists 4 causes of gaps.
4. Click **Open case** next to the first cause. Breakpoint creates a Jira work item for it.
5. Open the work item and expand **Breakpoint** under **Apps** to see the affected payments and the likely release.
6. Mark the work item **Done**, go back to the Breakpoint tab and click **Next week: fix worked**. The case changes to **Verified**. Choose **Next week: bug came back** instead to see **Recurring**.

To use your own data, click **Import files** and choose a ledger CSV and a payout CSV. Use **Delete all data** to start again.

Support: see [SUPPORT.md](SUPPORT.md). Privacy: see [PRIVACY.md](PRIVACY.md).

## Status

| Part | Status |
|---|---|
| Matching engine | Built and tested, including a 20,000-row import |
| Synthetic sample data | Built |
| Rovo agent and MCP | Built: list cases, explain a case, list its payments with masked references, find the likely release, add a finding |
| Database | Built and tested on Forge |
| CSV import and results page | Built |
| Jira cases and case panel | Built; case titles update after each import |
| Likely release from Teamwork Graph | Built. Since 8 Dec 2026 Teamwork Graph has returned empty deployment details; sample data uses labelled sample releases |
| Fix check (Verified / Recurring) | Built: a case marked Done is checked against newer payouts from the same provider and currency |
| Paystack and Stripe import presets | Not built yet; any CSV works with manual column mapping |

## Project structure

| Path | Purpose |
|---|---|
| `src/engine/` | Matches transactions, groups gaps, ranks releases and checks fixes |
| `src/db/` | Stores imported files and matching results |
| `static/app/` | The Breakpoint page in Jira |
| `src/actions/` | Actions available to Rovo and MCP |
| `samples/` | Synthetic payments and the results they should give |
| `test/` | Engine tests |
| `manifest.yml` | Forge app definition |

## Development

Installing the dependencies also installs Node 24 and the Forge CLI inside the project.

```powershell
npm.cmd install
npm.cmd --prefix static/app install
npm.cmd test
npm.cmd run typecheck
```

To deploy to your own Atlassian site, sign in and register your own copy of the app, which replaces the app ID in `manifest.yml`:

```powershell
npm.cmd run forge -- login
npm.cmd run forge -- register breakpoint
npm.cmd run build
npm.cmd run forge -- deploy -e development
npm.cmd run forge -- install -e development --site your-site.atlassian.net --product jira
```

On Windows, run Forge from PowerShell rather than Git Bash.

## Data

All sample data is synthetic. This repository contains no real payment or customer data.
