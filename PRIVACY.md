# Breakpoint privacy policy

Last updated: 18 December 2026

Breakpoint is a Jira app that compares a payment ledger file with a payment provider's payout file, groups the gaps by cause, and opens Jira work items for them. This policy explains what the app stores and where.

## Where your data lives

Breakpoint runs entirely on Atlassian Forge. All of its code and data stay inside Atlassian's cloud, on the same platform as your Jira site. The app does not send data to any server outside Atlassian, and the app's developer cannot see your data.

## What Breakpoint stores

When someone imports a CSV file, Breakpoint keeps only the columns it needs to match payments:

- the payment reference
- the kind of row (payment or refund)
- the currency, amount and fee
- the date and time

Breakpoint drops every other column in the file, so names, emails, card details or notes in your files are never stored.

It also stores:

- for each file: its name, the provider name you chose, a fingerprint of its contents (used to spot duplicates), its row count, the Atlassian account ID of the person who imported it, and when it was imported
- the results of each matching run: counts, the gaps found and their causes
- for each case: the Jira work item it is linked to, the Atlassian account ID of the person who opened it, and when

Each Jira space's data is kept separate.

## How Breakpoint uses Jira

Breakpoint reads and creates Jira work items in the spaces where it is used, and reads release and deployment information linked to them. It uses this only to open cases, show the likely release behind a gap, and check whether a fix worked.

## AI features

Breakpoint includes a Rovo agent and tools that AI assistants can use through Atlassian. When someone in your organization uses them, case details are shared with Atlassian's AI features, under Atlassian's own terms. Breakpoint does not send data to any other AI provider.

## Deleting data

Anyone who can import files in a space can use **Delete all data** on the Breakpoint page to remove that space's imported files, matching results and case records. Jira work items that were already created stay in Jira until you delete them there.

When the app is uninstalled, Atlassian deletes the app's stored data under its Forge data retention rules.

## What Breakpoint does not do

- It does not sell, share or rent your data.
- It does not use tracking or analytics.
- It does not move money or connect to payment providers. It only reads the files you import.

## Contact

Questions about this policy: kayceeanosike1@gmail.com
