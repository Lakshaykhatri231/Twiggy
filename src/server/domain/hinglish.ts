/**
 * Devanagari → Hinglish (Hindi in Latin letters), plus spoken numbers → digits.
 *
 * Two jobs:
 *  1. Safety. The allergen, budget and yes/no rules match Latin text. Without this step
 *     "मूंगफली नहीं" (no peanuts) would slip past every one of them.
 *  2. Display. A user who picked English or Hinglish never sees Devanagari.
 *
 * Common food and ordering words come from a lexicon, so they land on the exact spellings the
 * rules know. Anything else is transliterated letter by letter.
 */
import { dictionary } from "./dictionary";

const DEVANAGARI = /[\u0900-\u097F]/;
const DEVANAGARI_RUN = /[\u0900-\u097F\u200C\u200D]+/g;

export const hasDevanagari = (s: string) => DEVANAGARI.test(s);

const LEXICON_SOURCE: Record<string, string> = {
  // meals and times of day
  "सुबह": "subah", "दोपहर": "dopahar", "शाम": "shaam", "रात": "raat", "ब्रेकफास्ट": "breakfast", "ब्रेकफ़ास्ट": "breakfast", "लंच": "lunch", "डिनर": "dinner",
  // restaurant names
  "अर्बन": "urban", "जंक्शन": "junction", "कॉर्नर": "corner", "कार्नर": "corner", "स्वीट": "sweet", "कैफे": "cafe", "कैफ़े": "cafe", "किचन": "kitchen", "एक्सप्रेस": "express", "हाउस": "house", "पॉइंट": "point", "प्वाइंट": "point", "दरबार": "darbar", "हब": "hub", "कोस्टल": "coastal", "स्पाइस": "spice", "रॉयल": "royal", "ड्रैगन": "dragon", "ग्रीन": "green", "तड़का": "tadka", "ग्रिल": "grill", "टिफिन": "tiffin", "टिफ़िन": "tiffin", "यूजुअल": "usual", "यूज़ुअल": "usual",
  // yes / no / ordering
  "हाँ": "haan", "हां": "haan", "हा": "haan", "जी": "ji", "नहीं": "nahi", "नही": "nahi", "ना": "na", "मत": "mat", "रुको": "ruko", "ठीक": "theek",
  "है": "hai", "हैं": "hain", "हूँ": "hoon", "हूं": "hoon", "कर": "kar", "करो": "karo", "करूँ": "karoon", "करूं": "karoon", "दो": "do", "दूँ": "doon", "दूं": "doon", "दे": "de",
  "चलेगा": "chalega", "चलेगी": "chalegi", "बिल्कुल": "bilkul", "बिलकुल": "bilkul", "रहने": "rehne", "अभी": "abhi", "हटा": "hata", "हटाओ": "hatao",
  "ऑर्डर": "order", "आर्डर": "order", "कैंसिल": "cancel", "कैंसल": "cancel", "कन्फर्म": "confirm", "कंफर्म": "confirm", "प्लीज": "please", "प्लीज़": "please", "ओके": "ok", "यस": "yes", "नो": "no",
  // glue
  "मुझे": "mujhe", "मैं": "main", "मेरा": "mera", "मेरी": "meri", "हम": "hum", "हमें": "humein", "आप": "aap", "आपका": "aapka", "आपके": "aapke", "आपकी": "aapki", "कुछ": "kuch", "और": "aur", "भी": "bhi", "में": "mein", "से": "se", "के": "ke", "का": "ka", "की": "ki", "को": "ko",
  "अंदर": "andar", "अन्दर": "andar", "कम": "kam", "तक": "tak", "नीचे": "neeche", "बिना": "bina", "बगैर": "bagair", "बग़ैर": "bagair", "चाहिए": "chahiye", "चाहिये": "chahiye", "वाला": "wala", "वाली": "wali", "लिए": "liye", "ये": "yeh", "यह": "yeh", "क्या": "kya", "एक": "ek",
  "बहुत": "bahut", "ज्यादा": "zyada", "ज़्यादा": "zyada", "सिर्फ": "sirf", "सिर्फ़": "sirf", "शुद्ध": "shuddh", "भाई": "bhai", "खाना": "khana", "भूख": "bhook", "नाश्ता": "nashta", "लोग": "log", "लोगों": "logon", "मिनट": "minutes", "रुपये": "rupaye", "रुपए": "rupaye", "रुपया": "rupaye", "बजट": "budget",
  // numbers
  "तीन": "teen", "चार": "chaar", "पांच": "paanch", "पाँच": "paanch", "छह": "chhe", "छः": "chhe", "सात": "saat", "आठ": "aath", "नौ": "nau", "दस": "das", "सौ": "sau", "पचास": "pachaas", "डेढ़": "dedh", "ढाई": "dhai", "हजार": "hazaar", "हज़ार": "hazaar",
  // taste and diet
  "तीखा": "teekha", "तीखी": "teekhi", "तीखे": "teekhe", "मीठा": "meetha", "मीठी": "meethi", "चटपटा": "chatpata", "मिठाई": "mithai", "शाकाहारी": "shakahari", "वेज": "veg", "वेजिटेरियन": "vegetarian", "नॉनवेज": "nonveg", "जैन": "jain", "एलर्जी": "allergy", "ऐलर्जी": "allergy",
  // allergens
  "मूंगफली": "moongphali", "मूँगफली": "moongphali", "पीनट": "peanut", "पीनट्स": "peanuts", "नट्स": "nuts", "काजू": "kaju", "बादाम": "badam", "पिस्ता": "pista", "अखरोट": "akhrot", "दूध": "doodh", "दही": "dahi", "घी": "ghee", "मक्खन": "butter", "मलाई": "malai", "चीज़": "cheese", "डेयरी": "dairy", "लैक्टोज": "lactose",
  "अंडा": "anda", "अण्डा": "anda", "अंडे": "ande", "एग": "egg", "गेहूं": "gehun", "गेहूँ": "gehun", "मैदा": "maida", "आटा": "atta", "ग्लूटेन": "gluten", "सोया": "soya", "सोय": "soy", "झींगा": "jhinga", "केकड़ा": "kekda", "मछली": "machli", "तिल": "til", "सरसों": "sarson",
  // menu
  "बिरयानी": "biryani", "बिरियानी": "biryani", "पनीर": "paneer", "चिकन": "chicken", "मटन": "mutton", "प्रॉन": "prawn", "फिश": "fish", "करी": "curry", "राइस": "rice", "चावल": "rice", "दाल": "dal", "मखनी": "makhani", "बटर": "butter", "मसाला": "masala", "टिक्का": "tikka", "सलाद": "salad",
  "कढ़ाई": "kadai", "कड़ाही": "kadai", "कढ़ाही": "kadai", "चिली": "chilli", "चिल्ली": "chilli", "डोसा": "dosa", "दोसा": "dosa", "इडली": "idli", "सांभर": "sambar", "सांबर": "sambar", "मेदू": "medu", "वड़ा": "vada", "वडा": "vada", "पाव": "pav", "भाजी": "bhaji", "दाबेली": "dabeli", "भेल": "bhel", "पुरी": "puri", "पूरी": "puri", "पानी": "pani", "चाट": "chaat",
  "छोले": "chole", "भटूरे": "bhature", "आलू": "aloo", "पराठा": "paratha", "परांठा": "paratha", "जीरा": "jeera", "रवा": "rava", "उपमा": "upma", "खिचड़ी": "khichdi", "थाली": "thali", "रोगन": "rogan", "जोश": "josh", "गुलाब": "gulab", "जामुन": "jamun", "रसमलाई": "rasmalai", "चिक्की": "chikki", "मंचूरियन": "manchurian", "नूडल्स": "noodles", "हक्का": "hakka", "शेजवान": "schezwan", "फ्राइड": "fried", "दम": "dum", "हैदराबादी": "hyderabadi", "मैसूर": "mysore", "काठी": "kathi", "रोल": "roll", "कबाब": "kebab", "ब्राउनी": "brownie",
};
const LEXICON = new Map(Object.entries(LEXICON_SOURCE).map(([k, v]) => [k.normalize("NFC"), v]));

const VOWELS: Record<string, string> = { "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri", "ए": "e", "ऐ": "ai", "ऑ": "o", "ओ": "o", "औ": "au", "ऍ": "e" };
const MATRAS: Record<string, string> = { "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri", "े": "e", "ै": "ai", "ॉ": "o", "ो": "o", "ौ": "au", "ॅ": "e" };
const CONSONANTS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n", "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n", "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r", "ल": "l", "ळ": "l", "व": "v", "श": "sh", "ष": "sh", "स": "s", "ह": "h",
};
const NUKTA: Record<string, string> = { "क": "q", "ख": "kh", "ग": "g", "ज": "z", "ड": "d", "ढ": "dh", "फ": "f" };

function transliterate(word: string): string {
  const chars = [...word.normalize("NFD")];
  const out: { s: string; schwa: boolean }[] = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (CONSONANTS[ch]) {
      let s = CONSONANTS[ch];
      if (chars[i + 1] === "\u093C") {
        s = NUKTA[ch] ?? s;
        i++;
      }
      const next = chars[i + 1];
      if (next === "\u094D") {
        out.push({ s, schwa: false });
        i++;
      } else if (next && MATRAS[next]) {
        out.push({ s: s + MATRAS[next], schwa: false });
        i++;
      } else out.push({ s, schwa: true });
    } else if (VOWELS[ch]) out.push({ s: VOWELS[ch], schwa: false });
    else if (ch === "\u0902" || ch === "\u0901") out.push({ s: "n", schwa: false });
    else if (ch === "\u0964" || ch === "\u0965") out.push({ s: ".", schwa: false });
    else if (ch >= "\u0966" && ch <= "\u096F") out.push({ s: String(ch.charCodeAt(0) - 0x0966), schwa: false });
    // other signs (visarga, stray virama, joiners) are silent
  }
  // Hindi drops the unspoken "a" at the end of a word, and between a vowel and a consonant that has its own vowel
  return out
    .map((x, i) => {
      if (!x.schwa) return x.s;
      const last = i === out.length - 1;
      if (last && out.length > 1) return x.s;
      const prev = out[i - 1];
      const next = out[i + 1];
      if (prev && next && /[aeiou]$/.test(prev.s) && !next.schwa && /^[^aeiou.\d].*[aeiou]$/.test(next.s)) return x.s;
      return `${x.s}a`;
    })
    .join("");
}

/** Hindi script → Hinglish. Latin text passes through unchanged. */
export function toLatin(text: string): string {
  if (!hasDevanagari(text)) return text;
  return text.replace(DEVANAGARI_RUN, (run) =>
    run
      .split(/([\u0964\u0965\u0966-\u096F]+)/)
      .map((w) => (w ? (LEXICON.get(w.normalize("NFC")) ?? transliterate(w)) : ""))
      .join(""),
  );
}

// Words that are clearly Hindi in Latin letters. Ones that are also English ("do", "main", "to", "me") are left out.
const HINGLISH = new Set(
  (
    "hai hain hoon ho kar karo kardo karna doon dena chahiye chahie chaiye mujhe mera meri mere hum humein aap aapka tum kuch koi kya kyu kyun kaise kaun kaunsa kitna kitne aur bhi nahi nahin nai mat haan haanji ji " +
    "ke ka ki ko se mein pe wala wali wale bhai yaar arre acha achha accha theek thik bilkul abhi jaldi phir lekin agar bas sirf bahut zyada kam andar tak bina liye hatao hata dikkat mangwa mangao bhejo bhej lao khana bhook milega chalega raha rahi rahe gaya gayi " +
    "teekha teekhi tikha meetha chatpata"
  ).split(" "),
);

/** True when Latin-letter text is mostly Hindi: "Hatao, koi dikkat nahi hai". Dish names don't count either way. */
export function isHinglish(text: string): boolean {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const hits = words.filter((w) => HINGLISH.has(w)).length;
  return hits > 0 && hits / words.length >= 0.25;
}

const UNITS: Record<string, number> = dictionary({
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, cheh: 6, chhah: 6, saat: 7, aath: 8, nau: 9, das: 10, dedh: 1.5, dhai: 2.5, dhaai: 2.5,
  one: 1, a: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
});
const UNIT = Object.keys(UNITS).join("|");
const ENGLISH_UNIT = "one|two|three|four|five|six|seven|eight|nine";
const TEENS: Record<string, number> = dictionary({ eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, gyarah: 11, barah: 12, pandrah: 15 });
const ENGLISH_TENS: Record<string, number> = dictionary({ twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 });
const TENS: Record<string, number> = dictionary({ ...ENGLISH_TENS, pachaas: 50, pachas: 50, pachees: 25, pachis: 25, pachattar: 75, pachhattar: 75, bees: 20, tees: 30, chalis: 40, sattar: 70, assi: 80, nabbe: 90 });
/** "saadhe teen sau" is 350, "sawa sau" is 125, "paune do sau" is 175 */
const PART: Record<string, number> = dictionary({ sawa: 0.25, sava: 0.25, saadhe: 0.5, sadhe: 0.5, saade: 0.5, sade: 0.5, paune: -0.25, paun: -0.25 });
const COUNT = `(?:(${Object.keys(PART).join("|")})\\s+)?(?:(${UNIT}|${Object.keys(TEENS).join("|")}|\\d{1,2})\\s+)?`;
const REST = `(?:\\s+(?:and\\s+)?(${Object.keys(TENS).join("|")})\\b(?:[\\s-]+(${ENGLISH_UNIT})\\b)?)?`;
const THOUSANDS = new RegExp(`\\b${COUNT}(?:hazaar|hazar|hajar|thousand)\\b(?:\\s+(?:and\\s+)?(${UNIT}|\\d)\\s+(?:sau|hundred)\\b)?${REST}`, "g");
const HUNDREDS = new RegExp(`\\b${COUNT}(?:sau|hundred)\\b${REST}`, "g");
/** "two fifty" for 250 */
const SHORT = new RegExp(`\\b(${ENGLISH_UNIT})\\s+(${Object.keys(ENGLISH_TENS).join("|")})\\b(?!\\s+(?:min|mins|minutes?)\\b)`, "g");

const count = (part?: string, unit?: string) => (unit ? (UNITS[unit] ?? TEENS[unit] ?? Number(unit)) : 1) + (part ? PART[part] : 0);
const rest = (tens?: string, one?: string) => (tens ? TENS[tens] : 0) + (one ? UNITS[one] : 0);

/** "teen sau" → "300", "saadhe teen sau" → "350", "one thousand five hundred" → "1500". Expects lowercase text. */
export function spokenNumbers(t: string): string {
  return t
    .replace(THOUSANDS, (_m, part, unit, hundreds, tens, one) => String(count(part, unit) * 1000 + (hundreds ? count(undefined, hundreds) * 100 : 0) + rest(tens, one)))
    .replace(HUNDREDS, (_m, part, unit, tens, one) => String(count(part, unit) * 100 + rest(tens, one)))
    .replace(SHORT, (_m, unit, tens) => String(UNITS[unit] * 100 + TENS[tens]));
}
