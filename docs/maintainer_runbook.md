# Maintainer runbook

Run from the repository root, signed in with `gh` as the owner. Each command changes a GitHub setting.

```bash
R=bibymaths/chronosptm
```

**Before the rulesets:** the repository must be public. While it is private, CodeQL and dependency review do not run, and the
required checks would block every merge.

**Protect `main`:** pull requests and passing checks, no force push, no deletion. An admin can bypass it.

```bash
gh api -X POST repos/$R/rulesets --input .github/rulesets/protect-main.json
```

**Protect release tags:** a published `v*` tag cannot be moved or deleted, by anyone.

```bash
gh api -X POST repos/$R/rulesets --input .github/rulesets/protect-tags.json
```

**Check both, and the classic protection that may exist beside them** (both apply; the stricter rule wins).

```bash
gh api repos/$R/rulesets --jq '.[] | {id, name, enforcement}'
gh api repos/$R/branches/main/protection
```

**Update a ruleset after a check name changes** (a required check that never runs blocks every merge).

```bash
gh api -X PUT repos/$R/rulesets/RULESET_ID --input .github/rulesets/protect-main.json
```

**Private vulnerability reporting:** `SECURITY.md` points to it.

```bash
gh api -X PUT repos/$R/private-vulnerability-reporting
```

**Secret scanning and push protection:** stop a key before it reaches GitHub (free for public repositories).

```bash
gh api -X PATCH repos/$R -F 'security_and_analysis[secret_scanning][status]=enabled' \
  -F 'security_and_analysis[secret_scanning_push_protection][status]=enabled'
```

**Dependency alerts:** the dependency-review check and Dependabot need them.

```bash
gh api -X PUT repos/$R/vulnerability-alerts
gh api -X PUT repos/$R/automated-security-fixes
```

**Read-only workflow token by default:** each workflow asks for more where it needs it.

```bash
gh api -X PUT repos/$R/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false
```

**Discussions:** the issue chooser sends data and licence questions there.

```bash
gh repo edit $R --enable-discussions
```

**Merging:** squash by default. Use a merge commit only for stacked branches, that is when another open branch builds on this
one: a squash would give that branch conflicts. Rebase merges are off, and merged branches are deleted.

```bash
gh repo edit $R --enable-squash-merge --enable-merge-commit --enable-rebase-merge=false --delete-branch-on-merge
```

**Documentation site:** enable Pages, then start the first deploy. Until then the deploy workflow skips itself.

```bash
gh api -X POST repos/$R/pages -f build_type=workflow
gh workflow run docs-deploy.yml -R $R
gh repo edit $R --homepage https://bibymaths.github.io/chronosptm/
```

**Social card:** web page only. *Settings → General → Social preview*, upload `docs/assets/brand/social-preview.png`.

**Local hooks:** run the same public-safety check and gitleaks before every commit.

```bash
uvx pre-commit install
```
