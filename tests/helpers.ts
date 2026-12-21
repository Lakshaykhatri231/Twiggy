import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { restaurants } from "@/server/db/schema";
import { createEvalUser, parseProfileInput } from "@/server/auth/users";
import { invalidateCatalog } from "@/server/domain/catalog";

export async function makeUser(profile: Record<string, unknown>) {
  const u = await createEvalUser(parseProfileInput(profile));
  return { userId: u.id };
}

export async function setOpen(id: string, isOpen: boolean) {
  await db.update(restaurants).set({ isOpen }).where(eq(restaurants.id, id));
  invalidateCatalog();
}

export async function expectCode(p: Promise<unknown>, code: string) {
  try {
    await p;
  } catch (e) {
    const c = (e as { code?: string }).code;
    if (c !== code) throw new Error(`expected ${code}, got ${c}: ${(e as Error).message}`);
    return e as { code: string; details?: Record<string, unknown>; message: string };
  }
  throw new Error(`expected ${code}, but call succeeded`);
}
