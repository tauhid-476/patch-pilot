import { beforeEach, describe, expect, it, vi } from "vitest";

const { getServerSession, getRepoStore } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getRepoStore: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/repos/repository", () => ({ getRepoStore }));

import { DELETE } from "./route";

function routeContext(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("/api/repos/[id]", () => {
  beforeEach(() => {
    getServerSession.mockReset();
    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    getRepoStore.mockReset();
  });

  it("requires authentication and valid UUID", async () => {
    getServerSession.mockResolvedValue(null);
    expect(
      (
        await DELETE(
          new Request("http://localhost", { method: "DELETE" }),
          routeContext("11111111-1111-4111-8111-111111111111"),
        )
      ).status,
    ).toBe(401);

    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    expect(
      (
        await DELETE(
          new Request("http://localhost", { method: "DELETE" }),
          routeContext("not-a-uuid"),
        )
      ).status,
    ).toBe(400);
  });

  it("returns 404 when repo is missing or owned by another user", async () => {
    getRepoStore.mockReturnValue({
      deleteRepository: vi.fn(async () => false),
    });

    const response = await DELETE(
      new Request("http://localhost", { method: "DELETE" }),
      routeContext("11111111-1111-4111-8111-111111111111"),
    );

    expect(response.status).toBe(404);
  });

  it("removes an owned repository and returns 200", async () => {
    const deleteRepository = vi.fn(async () => true);
    getRepoStore.mockReturnValue({ deleteRepository });
    const repoId = "11111111-1111-4111-8111-111111111111";

    const response = await DELETE(
      new Request("http://localhost", { method: "DELETE" }),
      routeContext(repoId),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(deleteRepository).toHaveBeenCalledWith("user_1", repoId);
    expect(body).toEqual({ removed: true, id: repoId });
  });
});
