import { ingestPullRequestReview } from "./ingest-pull-request";
import { reindexRepositoryOnPush } from "./reindex-repo";
import { runAiPullRequestReview } from "./run-ai-review";

export const inngestFunctions = [
  reindexRepositoryOnPush,
  ingestPullRequestReview,
  runAiPullRequestReview,
];
