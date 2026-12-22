import type { StreamTextTransform, TextStreamPart, ToolSet } from "ai";
import { toLatin } from "../domain/hinglish";

/**
 * Guarantees in code (not just in the prompt) that a reply contains no Hindi script: used when the
 * user chose English or Hinglish. A Hindi word can be split across chunks, so an unfinished one is
 * held back until it is complete.
 */
export function latinOnly<T extends ToolSet>(): StreamTextTransform<T> {
  return () => {
    let held = "";
    let last: Extract<TextStreamPart<T>, { type: "text-delta" }> | null = null;
    return new TransformStream<TextStreamPart<T>, TextStreamPart<T>>({
      transform(part, controller) {
        if (part.type !== "text-delta") {
          if (held && last) controller.enqueue({ ...last, text: toLatin(held) });
          held = "";
          controller.enqueue(part);
          return;
        }
        const text = held + part.text;
        const tail = /[\u0900-\u097F\u200C\u200D]+$/.exec(text)?.[0] ?? "";
        held = tail;
        last = part;
        const ready = text.slice(0, text.length - tail.length);
        if (ready) controller.enqueue({ ...part, text: toLatin(ready) });
      },
      flush(controller) {
        if (held && last) controller.enqueue({ ...last, text: toLatin(held) });
      },
    });
  };
}
