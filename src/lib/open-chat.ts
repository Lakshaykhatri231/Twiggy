/**
 * Which Genie chat is open, so it is still there after a visit to Settings or Orders. It lasts until the user
 * starts a new chat, logs out, or leaves it alone for a few hours: an old chat should not greet them next day.
 * Not a secret: the server only ever loads a chat that belongs to the logged-in user.
 */
export const OPEN_CHAT_COOKIE = "genie-chat";
const IDLE_SECONDS = 3 * 60 * 60;

export function rememberChat(id: string) {
  document.cookie = `${OPEN_CHAT_COOKIE}=${id}; path=/; max-age=${IDLE_SECONDS}; samesite=lax`;
}

export function forgetChat() {
  document.cookie = `${OPEN_CHAT_COOKIE}=; path=/; max-age=0; samesite=lax`;
}
