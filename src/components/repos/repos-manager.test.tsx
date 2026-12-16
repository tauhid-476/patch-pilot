import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReposManager } from "./repos-manager";

describe("ReposManager", () => {
  it("renders empty state when no repositories are connected", () => {
    const html = renderToStaticMarkup(
      <ReposManager
        initialRepositories={[]}
        initialInstallations={[]}
        initialInstallationId={null}
        githubAppConfigured={true}
      />,
    );

    expect(html).toContain("No repositories connected yet");
    expect(html).toContain("Install GitHub App");
    expect(html).toContain("Add repository");
  });

  it("renders connected repositories without dumping accessible repos onto the page", () => {
    const html = renderToStaticMarkup(
      <ReposManager
        initialRepositories={[
          {
            id: "11111111-1111-4111-8111-111111111111",
            installationId: 5001,
            githubRepoId: 4201,
            owner: "octocat",
            name: "patch-pilot",
            fullName: "octocat/patch-pilot",
            defaultBranch: "main",
            lastIndexedCommit: null,
            status: "pending",
            createdAt: "2026-04-01T12:00:00.000Z",
          },
        ]}
        initialInstallations={[
          {
            id: "inst-1",
            installationId: 5001,
            accountLogin: "octocat",
            accountType: "User",
            repositorySelection: "selected",
            updatedAt: "2026-04-01T12:00:00.000Z",
          },
        ]}
        initialInstallationId={5001}
        initialAccessibleRepos={[
          {
            id: 4201,
            name: "patch-pilot",
            fullName: "octocat/patch-pilot",
            owner: "octocat",
            defaultBranch: "main",
            private: false,
            htmlUrl: "https://github.com/octocat/patch-pilot",
            description: "Connected repo",
            language: "TypeScript",
            updatedAt: null,
            connected: true,
            connectedRepoId: "11111111-1111-4111-8111-111111111111",
          },
          {
            id: 4202,
            name: "api-service",
            fullName: "octocat/api-service",
            owner: "octocat",
            defaultBranch: "develop",
            private: true,
            htmlUrl: "https://github.com/octocat/api-service",
            description: "Available repo",
            language: "Python",
            updatedAt: null,
            connected: false,
            connectedRepoId: null,
          },
        ]}
        githubAppConfigured={true}
      />,
    );

    expect(html).toContain("octocat/patch-pilot");
    expect(html).toContain("PENDING");
    expect(html).toContain("Disconnect");
    expect(html).toContain("Add repository");
    // Accessible repos stay inside the Add Repository modal until triggered.
    expect(html).not.toContain("octocat/api-service");
    expect(html).not.toContain("Filter accessible repositories");
  });

  it("renders explicit errors for configuration, install, DB, and GitHub failures", () => {
    const html = renderToStaticMarkup(
      <ReposManager
        initialRepositories={[]}
        initialInstallations={[
          {
            id: "inst-1",
            installationId: 5001,
            accountLogin: "octocat",
            accountType: "User",
            repositorySelection: "all",
            updatedAt: "2026-04-01T12:00:00.000Z",
          },
        ]}
        initialInstallationId={5001}
        initialAccessibleError="GitHub API rate limit reached. Retry in a moment."
        githubAppConfigured={false}
        loadError="Connected repositories could not be loaded."
        installBanner={{
          kind: "error",
          title: "Installation verification failed",
          message: "Could not verify ownership of that installation.",
        }}
      />,
    );

    expect(html).toContain("Platform GitHub App not configured");
    expect(html).toContain("Installation verification failed");
    expect(html).toContain("Failed to load repositories");
    expect(html).toContain("Connected repositories could not be loaded.");

    const octokitErrorHtml = renderToStaticMarkup(
      <ReposManager
        initialRepositories={[]}
        initialInstallations={[
          {
            id: "inst-1",
            installationId: 5001,
            accountLogin: "octocat",
            accountType: "User",
            repositorySelection: "all",
            updatedAt: "2026-04-01T12:00:00.000Z",
          },
        ]}
        initialInstallationId={5001}
        initialAccessibleError="GitHub API rate limit reached. Retry in a moment."
        githubAppConfigured={true}
      />,
    );

    expect(octokitErrorHtml).toContain("Could not reach GitHub");
    expect(octokitErrorHtml).toContain(
      "GitHub API rate limit reached. Retry in a moment.",
    );
    expect(octokitErrorHtml).toContain("Retry");
  });
});
