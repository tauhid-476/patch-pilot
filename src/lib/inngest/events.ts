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
