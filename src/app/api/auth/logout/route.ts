import { endSession } from "@/server/auth/session";
import { json } from "@/server/http/respond";

export async function POST() {
  await endSession();
  return json({ ok: true });
}
