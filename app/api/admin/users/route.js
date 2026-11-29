import { adminRoute } from "@/lib/admin/route";
import { listUsers } from "@/lib/admin/users";
import { parsePaging, parseSearch } from "@/lib/admin/validate";

// ?q= (name or email, at most 100 characters) &page= &limit= (1–100)
export const GET = adminRoute(
  async (req) => {
    const params = req.nextUrl.searchParams;
    const { page, limit } = parsePaging(params);
    return listUsers({ q: parseSearch(params.get("q")), page, limit });
  },
  { name: "users_list" },
);
