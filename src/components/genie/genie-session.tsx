"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { forgetChat } from "@/lib/open-chat";
import { GenieChat, type GenieChatProps } from "./genie-chat";

/** Keeps the open chat until the user asks for a new one. The server picks it by ?c=<id> or the open-chat cookie. */
export function GenieSession(props: Omit<GenieChatProps, "onNewChat">) {
  const [restarts, setRestarts] = useState(0);
  const router = useRouter();

  // The browser's Back button shows this page as it was first loaded, without the messages since then
  // and with the old address. Ask the server for the current one; the page's key swaps the chat in if it differs.
  useEffect(() => router.refresh(), [router]);

  function newChat() {
    forgetChat();
    window.history.replaceState(null, "", "/genie");
    setRestarts((n) => n + 1);
  }

  if (!restarts) return <GenieChat {...props} onNewChat={newChat} />;
  return <GenieChat key={restarts} {...props} conversationId={null} initialMessages={[]} refreshCart onNewChat={newChat} />;
}
