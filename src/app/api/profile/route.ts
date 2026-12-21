import { parseProfileInput, updateProfile } from "@/server/auth/users";
import { getProfile, presentProfile } from "@/server/domain/profile";
import { readJson } from "@/server/http/respond";
import { withUser } from "@/server/http/route";

export const PUT = withUser(async ({ userId, req }) => {
  await updateProfile(userId, parseProfileInput(await readJson(req)));
  return { profile: presentProfile(await getProfile(userId)) };
});
