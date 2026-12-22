"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { GenieChat, type GenieChatProps } from "./genie-chat";

/**
 * Starts a new chat when the user opens /genie from inside a chat. The chat adds ?c=<id> to the URL without
 * a navigation, so Next.js treats a link back to /genie as the same page and would keep the old chat on screen.
 */
export function GenieSession(props: GenieChatProps) {
  const c = useSearchParams().get("c");
  const [lastC, setLastC] = useState(c);
  const [restarts, setRestarts] = useState(0);
  if (c !== lastC) {
    setLastC(c);
    if (!c) setRestarts(restarts + 1);
  }
  if (!restarts) return <GenieChat {...props} />;
  return <GenieChat key={restarts} {...props} conversationId={null} initialMessages={[]} refreshCart />;
}
