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
