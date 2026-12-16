import { ingestPullRequestReview } from "./ingest-pull-request";
import { reindexRepositoryOnPush } from "./reindex-repo";

export const inngestFunctions = [
  reindexRepositoryOnPush,
  ingestPullRequestReview,
];
