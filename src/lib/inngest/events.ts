import { eventType, staticSchema } from "inngest";

export type GitHubRepoPushEventData = {
  deliveryId: string;
  repoId: string;
  userId: string;
  installationId: number;
  owner: string;
  name: string;
  branch: string;
  commitSha: string;
};

export const githubRepoPushEvent = eventType("github/repo.push", {
  schema: staticSchema<GitHubRepoPushEventData>(),
});

export type GitHubPullRequestEventData = {
  deliveryId: string;
  repoId: string;
  userId: string;
  installationId: number;
  owner: string;
  name: string;
  prNumber: number;
  prTitle: string;
  commitSha: string;
  baseBranch: string | null;
  headBranch: string | null;
  prUrl: string | null;
  action: "opened" | "synchronize";
};

export const githubPullRequestEvent = eventType("github/pull_request.review", {
  schema: staticSchema<GitHubPullRequestEventData>(),
});

export type ReviewAiRequestedEventData = {
  reviewId: string;
  repoId: string;
  userId: string;
  allowPlatformFallback?: boolean;
};

export const reviewAiRequestedEvent = eventType("review/ai.requested", {
  schema: staticSchema<ReviewAiRequestedEventData>(),
});

export type ReviewVerificationRequestedEventData = {
  reviewId: string;
  repoId: string;
  userId: string;
  allowPlatformFallback?: boolean;
};

export const reviewVerificationRequestedEvent = eventType(
  "review/verification.requested",
  {
    schema: staticSchema<ReviewVerificationRequestedEventData>(),
  },
);

export type ReviewCommentRequestedEventData = {
  reviewId: string;
  repoId: string;
  userId: string;
};

export const reviewCommentRequestedEvent = eventType(
  "review/comment.requested",
  {
    schema: staticSchema<ReviewCommentRequestedEventData>(),
  },
);
