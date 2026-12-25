/**
 * Genie may say that an order went through only when it did. With the order tools taken away for a turn (a doubt,
 * or a slow model provider), the model once answered "haan, mangwa do" with "Order place kar diya hai!".
 * Nothing had been ordered, but the user would have waited for food. So code reads each sentence before it is shown.
 */
import type { StreamTextTransform, TextStreamPart, ToolSet } from "ai";
import type { Language } from "@/lib/language";
import { isHinglish, toLatin } from "../domain/hinglish";

const PLACED =
  /\bi(?:['’]?ve| have)? (?:just |now |successfully )*(?:placed|confirmed) (?:your|the|it|an?)\b|\border(?:['’]?s| is| has been| was)? (?:now |just |successfully |already )*(?:placed|confirmed)\b|\bit(?:['’]?s| is| has been| was) (?:now |just |successfully |already )*(?:placed|confirmed)\b|\border\b(?: [^\s,;:]+){0,8}? (?:is|was|has(?: (?:now|just|already|successfully))* been) (?:now |just |successfully |already )*(?:placed|confirmed)\b|\border(?: [^\s,;:]+){0,8}?(?:['’]s| is| hai)? (?:now )?on (?:its|the) way\b|\bi(?:['’]?ve| have) (?:just |now |successfully |already )*ordered\b|\bit(?:['’]s| is| has been) (?:now |just |successfully |already )*ordered\b|^\W*(?:done[,!.]* )?ordered\b|\b(?:order|place|ples|confirm) (?:ho (?:ga(?:ya|yi|ye)|chuk[aie])|(?:kar|laga|bhej|de) di(?:ya|a))\b/;
/** "once the order is placed", "order place nahi hua", "after I have placed it" */
const NOT_A_CLAIM = /\b(?:once|after|before|when|until|till|unless|if|not|never|no|nothing|yet|cannot|jab|agar|nahi|nahin|baad|pehle)\b|n['’]t\b/;

/** Does this sentence tell the user that their order went through? */
export function saysPlaced(sentence: string): boolean {
  const s = toLatin(sentence).toLowerCase();
  return !s.trim().endsWith("?") && PLACED.test(s) && !NOT_A_CLAIM.test(s);
}

const NOT_YET: Record<Language, string> = {
  en: "Your order hasn’t been placed yet. Shall I place it?",
  hinglish: "Order abhi place nahi hua hai. Kya main place kar doon?",
  hi: "ऑर्डर अभी नहीं हुआ है। क्या मैं कर दूँ?",
};

/** Next to words about an earlier order, "your order" would be unclear. */
const CART_NOT_YET: Record<Language, string> = {
  en: "The food in your cart hasn’t been ordered yet. Shall I place the order?",
  hinglish: "Cart wala khana abhi order nahi hua hai. Kya main order place kar doon?",
  hi: "कार्ट वाला खाना अभी ऑर्डर नहीं हुआ है। क्या मैं कर दूँ?",
};

/**
 * `check` is asked at the moment of the claim. "replace": nothing was ordered, so the truth stands in for the claim
 * and for whatever follows it. "add": an earlier order exists that the sentence may be about, so it stays.
 */
export function honestAboutOrders<T extends ToolSet>(check: () => "fine" | "replace" | "add", language?: Language): StreamTextTransform<T> {
  return () => {
    let held = "";
    let corrected: "replace" | "add" | null = null;
    let last: Extract<TextStreamPart<T>, { type: "text-delta" }> | null = null;

    const read = (sentence: string): string => {
      const verdict = corrected || saysPlaced(sentence) ? check() : "fine";
      if (verdict === "fine") return sentence; // also after a correction, when the order did go through later in the turn
      if (corrected) return corrected === "replace" ? "" : sentence;
      corrected = verdict;
      const truth = (verdict === "add" ? CART_NOT_YET : NOT_YET)[language ?? (isHinglish(sentence) ? "hinglish" : "en")];
      return verdict === "replace" ? `${/^\s*/.exec(sentence)![0]}${truth}` : `${sentence.trimEnd()} ${truth} `;
    };

    return new TransformStream<TextStreamPart<T>, TextStreamPart<T>>({
      transform(part, controller) {
        if (part.type !== "text-delta") {
          const text = held && read(held);
          if (text && last) controller.enqueue({ ...last, text });
          held = "";
          controller.enqueue(part);
          return;
        }
        last = part;
        held += part.text;
        // a full stop counts only with a space after it: "★4.6" is not the end of a sentence
        const sentences = held.match(/[\s\S]*?(?:[.!?।](?=\s)|\n)/g) ?? [];
        if (!sentences.length) return;
        held = held.slice(sentences.join("").length);
        const text = sentences.map(read).join("");
        if (text) controller.enqueue({ ...part, text });
      },
      flush(controller) {
        const text = held && read(held);
        if (text && last) controller.enqueue({ ...last, text });
      },
    });
  };
}
