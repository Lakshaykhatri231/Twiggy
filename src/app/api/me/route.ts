import { getProfile, presentProfile } from "@/server/domain/profile";
import { withUser } from "@/server/http/route";

export const GET = withUser(async ({ userId }) => {
  const p = await getProfile(userId);
  return { user: { id: userId, name: p.name, email: p.email }, profile: { ...presentProfile(p), locality: p.locality, address_line: p.addressLine } };
});
