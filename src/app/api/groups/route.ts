import { startGroup } from "@/server/domain/groups";
import { appUrl } from "@/server/http/respond";
import { withUser } from "@/server/http/route";

/** Host: turn the active cart into a shareable group order. */
export const POST = withUser(async ({ userId, req }) => {
  const { group, created } = await startGroup(userId);
  return { token: group.shareToken, share_url: `${appUrl(req)}/g/${group.shareToken}`, expires_at: group.expiresAt, created, friends_any_diet: group.friendsAnyDiet };
});
