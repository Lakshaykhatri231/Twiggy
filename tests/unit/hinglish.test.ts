import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyReply, extractTurnConstraints, needsClarification } from "@/server/agent/constraints";
import { hasDevanagari, isHinglish, spokenNumbers, toLatin } from "@/server/domain/hinglish";
import { closestMenuWords } from "@/server/domain/menu-words";

const dishes = JSON.parse(readFileSync("data/dishes.json", "utf8")) as { name: string }[];
const vocab = new Set(dishes.flatMap((d) => d.name.split(" (")[0].toLowerCase().split(" ")));

describe("toLatin", () => {
  it("writes Hindi as Hinglish", () => {
    expect(toLatin("मुझे कुछ तीखा चाहिए, 300 के अंदर, मूंगफली नहीं।")).toBe("mujhe kuch teekha chahiye, 300 ke andar, moongphali nahi.");
    expect(toLatin("Chilli Paneer मिलेगा क्या?")).toBe("Chilli Paneer milega kya?");
  });
  it("never leaves Devanagari behind, even for unknown words", () => {
    for (const s of ["स्वादिष्ट व्यंजन", "ज़रूर, क़ीमत ₹२५० है", "कृपया प्रतीक्षा करें", "ॐ श्री"]) expect(hasDevanagari(toLatin(s)), s).toBe(false);
    expect(toLatin("₹२५०")).toBe("₹250");
  });
  it("leaves Latin text alone", () => expect(toLatin("Kadai Paneer, ₹272")).toBe("Kadai Paneer, ₹272"));
});

it("isHinglish tells Hinglish from English", () => {
  for (const s of ["Hatao hatao, koi dikkat nahi hai.", "haan kar do", "mujhe Chilli Paneer chahiye", "kuch teekha 300 ke andar"]) expect(isHinglish(s), s).toBe(true);
  for (const s of ["Yes, place it", "I want one dabeli and two medu vada", "do you have Kadai Paneer?", "make it two", "remove the main dish", "Chole Bhature"]) expect(isHinglish(s), s).toBe(false);
});

describe("safety rules understand Hindi script and speech", () => {
  it("allergens", () => {
    for (const s of ["मूंगफली नहीं", "बिना मूंगफली", "मूंगफली के बिना कुछ तीखा", "मुझे मूंगफली से एलर्जी है", "moongphali se allergy hai", "peanut bilkul nahi"]) expect(extractTurnConstraints(s).allergens, s).toEqual(["peanut"]);
    expect(extractTurnConstraints("अंडा मत डालना").allergens).toEqual(["egg"]);
  });
  it("diet", () => {
    expect(extractTurnConstraints("मैं शाकाहारी हूँ").diet).toBe("veg");
    expect(extractTurnConstraints("sirf veg chahiye").diet).toBe("veg");
  });
  it("budget, including spoken numbers", () => {
    for (const s of ["300 रुपये के अंदर", "तीन सौ के अंदर", "teen sau ke andar", "300 rupaye ke andar", "under three hundred", "under three hundred rupees"]) expect(extractTurnConstraints(s).maxTotal, s).toBe(300);
    expect(extractTurnConstraints("dhai sau ke andar").maxTotal).toBe(250);
    expect(spokenNumbers("two hundred fifty")).toBe("250");
  });
  it("time and spice", () => {
    expect(extractTurnConstraints("30 मिनट में")).toMatchObject({ maxEtaMinutes: 30 });
    expect(extractTurnConstraints("कुछ तीखा")).toMatchObject({ minSpice: 3 });
    expect(extractTurnConstraints("zyada teekha nahi")).toMatchObject({ maxSpice: 2 });
  });
  it("yes and no", () => {
    for (const s of ["हाँ", "हां जी", "ठीक है", "हाँ, कर दो"]) expect(classifyReply(s), s).toBe("affirmative");
    for (const s of ["नहीं", "मत करो", "अभी नहीं"]) expect(classifyReply(s), s).toBe("negative");
  });
});

describe("dish names as people say them", () => {
  it("maps common spellings to the menu", () => {
    const cases: Record<string, string[]> = { chilly: ["chilli"], panner: ["paneer"], bhatoora: ["bhature"], biriyani: ["biryani"], vadapav: ["vada", "pav"], dabelli: ["dabeli"], rasmalaai: ["rasmalai"], kadhai: ["kadai"], schezuan: ["schezwan"] };
    for (const [said, want] of Object.entries(cases)) expect(closestMenuWords(said, vocab), said).toEqual(want);
  });
  it("doesn't invent matches", () => {
    for (const w of ["pizza", "burger", "momos", "something", "nice", "sushi", "pasta", "address", "please"]) expect(closestMenuWords(w, vocab), w).toEqual([]);
  });
  it("every dish on the menu counts as a food request, in English too", () => {
    const ctx = { hasHistory: false, cartEmpty: true, hasPastOrders: false, menuWords: vocab };
    for (const n of new Set(dishes.map((d) => d.name.split(" (")[0]))) expect(needsClarification(`I want ${n}`, ctx), n).toBeNull();
    for (const s of ["two medu vada", "2 dosa", "दो मेदू वड़ा चाहिए", "one more dabeli"]) expect(needsClarification(s, ctx), s).toBeNull();
    for (const s of ["something nice", "kuch accha sa", "make it two", "same again", "that one", "two more", "add another"]) expect(needsClarification(s, ctx), s).toBeTruthy();
  });
});
