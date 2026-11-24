import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    "/pos",
    "/kitchen",
    "/admin/:path*",
    "/login",
    "/r/:slug/:path*",
    "/super-admin/:path*",
  ],
};
