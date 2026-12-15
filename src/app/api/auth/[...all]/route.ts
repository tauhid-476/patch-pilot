import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";

const handler = toNextJsHandler(async (request: Request) => {
  if (!process.env.DATABASE_URL) {
    return Response.json(
      { error: "Auth database is not configured" },
      { status: 503 },
    );
  }
  return getAuth().handler(request);
});

export const { GET, POST } = handler;
