# Breakpoint support

## Getting help

- **Email:** kayceeanosike1@gmail.com
- **Bugs and requests:** open an issue at https://github.com/anosike-jayson/breakpoint/issues

We usually reply within two working days (West Africa Time, UTC+1).

## What to include

- your Jira site address and the space key
- what you did, what you expected, and what happened instead
- the exact message Breakpoint showed, if any
- the CSV headers of the file involved, but not the payment rows

Please don't send real payment data, passwords or API tokens.

## Common questions

**My file won't import.** Each file can have up to 20,000 rows. Split bigger files, for example one per week. The file needs a reference, amount, currency and date column.

**I can't import files or open cases.** You need permission to create work items in that Jira space. Ask a Jira admin.

**"Nothing could be checked yet."** Breakpoint needs both a ledger file and a payout file covering the same dates and provider.

**A case says "Waiting".** Breakpoint marks a fix as verified once at least 50 new payments from the same provider and currency have been checked with no new gaps of that kind. Import newer files to continue.
