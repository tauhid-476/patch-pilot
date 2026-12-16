# 08: PR webhook → diff parse → review record

**What to build:** A `pull_request` opened/synchronize event is verified and deduped by deliveryId + commitSha, the PR diff is fetched and parsed into changed files and hunks, and a `pr_reviews` row is created. The new review appears in the dashboard list with its changed files.

**Blocked by:** 07 (Webhooks + incremental re-index)

**Status:** done

**TDD:** yes

- [x] `pull_request` opened/synchronize is accepted; other actions ignored
- [x] Dedupe by deliveryId + commitSha prevents duplicate reviews
- [x] Diff is parsed into files/hunks with line ranges
- [x] A `pr_reviews` row is created with pending status
- [x] Reviews list page shows the review and its changed files
- [x] Tests cover the diff parser on multi-file/multi-hunk diffs
