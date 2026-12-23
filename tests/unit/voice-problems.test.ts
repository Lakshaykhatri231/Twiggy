import { describe, expect, it } from "vitest";
import { plainScript, plainSpeech } from "@/server/agent/voice";
import { keepsProblem, problemFirst, problemSentences } from "@/server/agent/voice-problems";

const DISHES = ["Masala Dosa", "Pav Bhaji", "Vada Pav"];
const DELHI = "Sorry for the confusion! Pehle Delhi ka restaurant tha cart mein, isliye Hyderabad ke dosa order nahi kar paaya. Abhi Hyderabad ke dosa options dikhaye hain. Aap batao, kaunsa dosa chahiye, main turant add karke order kar deta hoon.";

describe("finding what went wrong in a reply", () => {
  it.each([
    [DELHI, 2],
    ["Pav Bhaji contains dairy, which you're allergic to, so I can't add it. Shall I find something else?", 1],
    ["Urban Junction 109 is closed right now. Want another place?", 1],
    ["माफ़ कीजिए, यह रेस्टोरेंट बंद है। कुछ और देखें?", 1],
    ["The total is ₹620, which is over your ₹500 limit. Should I remove a dish?", 1],
    ["Your order is placed! Total ₹272, about 22 minutes.", 0],
    ["Here are some dosas:\n- **Masala Dosa** · ₹272\nWhich one?", 0],
    ["Aur kuch nahi chahiye?", 0],
  ])("%s", (reply, n) => expect(problemSentences(reply)).toHaveLength(n));
});

describe("the problem is said first", () => {
  const first = (quoted: string, spoken: string, reply = DELHI) => problemFirst(reply, quoted, spoken, DISHES, plainSpeech);
  const problem = "Sorry for the confusion! Pehle Delhi ka restaurant tha cart mein, isliye Hyderabad ke dosa order nahi kar paaya.";

  it("keeps a good spoken version, also in Hindi script", () => {
    const good = "अरे सॉरी, cart में पहले Delhi का restaurant था, इसलिए Hyderabad का dosa order नहीं हो पाया.";
    expect(first(problem, good)).toBe(good);
  });
  it.each([
    ["nothing", ""],
    ["no apology", "Cart mein Delhi ka restaurant tha, isliye Hyderabad ka dosa order nahi hua."],
    ["no reason", "Sorry yaar, thoda confusion ho gaya!"],
    ["the wrong city", "Sorry, cart mein Mumbai ka restaurant tha, isliye Hyderabad ka dosa order nahi hua."],
  ])("reads Genie's own words when the spoken version has %s", (_n, spoken) => expect(first(problem, spoken)).toBe(problem));
  it("a model that says NONE can't hide the problem", () => expect(first("", "")).toBe(problem));
  it("stays silent when nothing went wrong, whatever the model marks", () => {
    expect(first("I failed", "Sorry!", "Your order is placed! Total ₹272.")).toBe("");
  });
  it("an allergen has to be named", () => {
    const p = "Pav Bhaji contains dairy, so I can't add it.";
    expect(keepsProblem("Sorry, I can't add Pav Bhaji.", p, DISHES)).toBe(false);
    expect(keepsProblem("I can't add Pav Bhaji, it has dairy in it.", p, DISHES)).toBe(true);
  });
  it("the fallback also starts with the problem and keeps the question", () => {
    const said = plainScript(`Here are some other places. ${"Another nice dish. ".repeat(30)}Sorry, Urban Junction is closed today. Which one?`);
    expect(said.startsWith("Sorry, Urban Junction is closed today.")).toBe(true);
    expect(said.endsWith("Which one?")).toBe(true);
    expect(said.length).toBeLessThan(400);
  });
});
