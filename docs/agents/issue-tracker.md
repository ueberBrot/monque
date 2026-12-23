# Issue tracker: GitHub

Issues and specs for this repo live in `ueberBrot/monque` GitHub Issues.
Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body-file <body-file>`. Write multiline bodies to a file first.
- **Read an issue**: `gh issue view <number> --comments`, filtering comments by `jq` and also fetching labels.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Comment on an issue**: `gh issue comment <number> --body-file <body-file>`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --comment "..."`

Infer the repo from `git remote -v` -- `gh` does this automatically when run inside a clone.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --comments`.

## Sub-issues and dependencies

Create the issues first, then link them:

- **Resolve database IDs**: `gh api repos/{owner}/{repo}/issues/<number> --jq .id`.
  Relationship endpoints take this numeric database ID, not the issue number or GraphQL node ID.
- **Add a sub-issue**: `gh api --method POST repos/{owner}/{repo}/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>`.
- **Add a blocker**: `gh api --method POST repos/{owner}/{repo}/issues/<ticket>/dependencies/blocked_by -F issue_id=<blocker-db-id>`.

If sub-issues are unavailable, add `Part of #<parent>` to each ticket. If native dependencies
are unavailable, add `Blocked by: #<number>, ...` to the ticket body. Surface authentication
and permission errors instead of treating them as missing feature support.

See GitHub's [sub-issue API](https://docs.github.com/en/rest/issues/sub-issues) and
[issue dependency API](https://docs.github.com/en/rest/issues/issue-dependencies).
