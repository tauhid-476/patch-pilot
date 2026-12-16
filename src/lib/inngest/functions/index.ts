import { ingestPullRequestReview } from "./ingest-pull-request";
import { postPullRequestReviewComment } from "./post-review-comment";
import { reindexRepositoryOnPush } from "./reindex-repo";
import { runAiPullRequestReview } from "./run-ai-review";
import { verifyPullRequestFixes } from "./verify-review-findings";

export const inngestFunctions = [
  reindexRepositoryOnPush,
  ingestPullRequestReview,
  runAiPullRequestReview,
  verifyPullRequestFixes,
  postPullRequestReviewComment,
];
