// Draws the pictures in ARCHITECTURE.md, in the look of the site's home page.
// npx -y -p playwright@1 node docs/diagrams/draw.mjs   (or set PLAYWRIGHT to an installed copy)
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");

/** kind: leaf | dark | say (yellow bubble) | chit (paper bill) | rule (red edge); lean: which corner is cut */
const node = (x, y, w, h, kind, title, sub = "", lean = "r") =>
  `<div class="n ${kind} ${lean}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><b>${title}</b>${sub ? `<span>${sub}</span>` : ""}</div>`;
const text = (x, y, w, t, cls = "") => `<div class="t ${cls}" style="left:${x}px;top:${y}px;width:${w}px">${t}</div>`;
const line = (d, cls = "") => `<path d="${d}" class="${cls}" ${cls.includes("plain") ? "" : `marker-end="url(#${cls.includes("red") ? "ar" : "a"})"`}/>`;
const board = (id, h, title, body, lines) =>
  `<section id="${id}" style="height:${h}px"><h1>${title}</h1><svg width="1200" height="${h}"><defs>
  <marker id="a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#b39a5b" stroke="none"/></marker>
  <marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#ff7b6e" stroke="none"/></marker>
  </defs>${lines.join("")}</svg>${body.join("")}</section>`;

const system = board("system", 720, "Every order goes through the same rules", [
  node(40, 120, 210, 92, "dark", "Web pages", "menus, cart, orders"),
  node(40, 280, 210, 92, "dark", "Other AI apps", "Claude, Cursor, MCP Inspector"),
  node(40, 470, 210, 92, "say", "You, in the chat", "typed or spoken"),
  node(330, 120, 210, 92, "leaf", "REST routes", "session cookie"),
  node(330, 280, 210, 92, "leaf", "/mcp", "Streamable HTTP, bearer token"),
  node(330, 470, 210, 112, "leaf", "Genie", "reads your limits, asks, and holds the last gate"),
  node(605, 120, 56, 252, "gate", "Auth", ""),
  node(730, 120, 250, 252, "big", "Domain", "search and ETA<br>cart and bill<br>diet and allergy checks<br>confirmation ids<br>orders and tracking"),
  node(1050, 196, 110, 100, "db", "Postgres", ""),
  node(730, 470, 200, 112, "dark", "AI model", "Azure OpenAI, or Gemini as backup"),
  node(960, 470, 200, 112, "dark", "Speech", "Azure voice, Gemini transcription"),
  text(452, 408, 330, "MCP, with your own token"),
  text(40, 654, 1120, "Genie has no private way in. It uses the same MCP server as everyone else.", "foot"),
], [
  line("M250 166H322"), line("M250 326H322"), line("M250 516H322"),
  line("M540 166H597"), line("M540 326H597"), line("M661 166H722"), line("M661 326H722"), line("M980 246H1042"),
  line("M435 470V380"), line("M540 526H722"), line("M480 582V598Q480 614 496 614H1044Q1060 614 1060 598V590"),
]);

const L = 40, G = 430, S = 820, W = 340;
const order = board("order", 1120, "How an order is placed", [
  text(L, 92, W, "You", "lane"), text(G, 92, W, "Genie", "lane"), text(S, 92, W, "Twiggy server", "lane"),
  node(L, 140, W, 74, "say", "“dosa under 300,<br>no peanuts”"),
  node(G, 160, W, 96, "leaf", "Reads your limits in code", "no peanut, ₹300 at most,<br>before any AI"),
  node(S, 200, W, 112, "leaf", "Finds dishes, fills the cart", "every dish checked: diet, allergens, open, in range", "l"),
  node(S, 372, W, 176, "chit", "Bill", "<i>1 × Masala Dosa<u>₹228</u></i><i>confirmation id<u>cnf_…</u></i><em>Works once, for 10 minutes</em>"),
  node(G, 412, W, 96, "leaf", "Shows the bill and asks", "nothing is ordered yet"),
  node(L, 470, W, 74, "say", "“haan kar do”"),
  node(G, 592, W, 112, "rule", "The gate", "Did you see this bill? Is this really a yes? Code decides, not the model"),
  node(L, 646, W, 96, "dark", "Not sure? No order", "Genie asks you again"),
  node(S, 742, W, 112, "rule", "Checks everything again", "and uses the id once, in one transaction"),
  node(L, 900, 730, 104, "big wide", "Order placed", "Placed, accepted, cooking, on the way, delivered: live in the chat"),
  text(L, 1046, 1120, "A yes is only good for the exact bill you saw. Change the cart and the old id stops working.", "foot"),
], [
  line("M380 190H422"), line("M770 220H812"), line("M990 312V364"), line("M820 460H778"), line("M430 492H388"),
  line("M210 544V570Q210 618 260 618H422"), line("M430 680H388", "red"), line("M600 704V746Q600 798 650 798H812"), line("M990 854V902Q990 952 940 952H778"),
]);

const T = (x, y, name, sub, kind = "dark") => node(x, y, 164, 88, `tab ${kind}`, name, sub);
const c = [0, 1, 2, 3, 4, 5].map((i) => 40 + i * 191);
/** a forked end: "many" of these */
const many = (x, y, dir) => line({ l: `M${x} ${y - 10}L${x - 14} ${y}L${x} ${y + 10}`, r: `M${x} ${y - 10}L${x + 14} ${y}L${x} ${y + 10}`, b: `M${x - 10} ${y}L${x} ${y + 14}L${x + 10} ${y}` }[dir], "plain");
const link = (i, y) => line(`M${c[i] + 164} ${y}H${c[i + 1]}`, "plain");
const data = board("data", 610, "Data model", [
  T(c[0], 110, "profiles", "diet, allergens, address"), T(c[0], 256, "api_tokens", "stored as hashes"), T(c[0], 402, "conversations", "chats with Genie"),
  T(c[1], 256, "users", "one per person", "say"),
  T(c[2], 256, "carts", "one active per user", "leaf"), T(c[3], 256, "order_previews", "the bill and its id", "leaf"), T(c[4], 256, "orders", "keeps its own copy", "leaf"), T(c[5], 256, "order_events", "each status change", "leaf"),
  T(c[2], 110, "cart_items", "dish and quantity", "leaf"), T(c[3], 110, "dishes", "price, allergens"), T(c[4], 110, "restaurants", "city, hours, open"),
  T(c[2], 402, "group_orders", "the shared link"), T(c[3], 402, "group_members", "each friend’s diet"),
  text(c[4], 436, 330, "A forked end means many.", "small"),
  text(40, 538, 1120, "The user id always comes from the login or token, never from what the caller sends.", "foot"),
], [
  line(`M${c[1]} 280H${c[1] - 6}Q${c[1] - 13} 280 ${c[1] - 13} 270V166Q${c[1] - 13} 154 ${c[1] - 27} 154`, "plain"), link(0, 300), many(c[0] + 164, 300, "r"),
  line(`M${c[1]} 320H${c[1] - 6}Q${c[1] - 13} 320 ${c[1] - 13} 330V446H${c[0] + 164}`, "plain"), many(c[0] + 164, 446, "r"),
  link(1, 300), many(c[2], 300, "l"), link(2, 300), many(c[3], 300, "l"), link(3, 300), link(4, 300), many(c[5], 300, "l"),
  line(`M${c[2] + 82} 256V198`, "plain"), many(c[2] + 82, 198, "b"), link(2, 154), many(c[2] + 164, 154, "r"), link(3, 154), many(c[3] + 164, 154, "r"),
  line(`M${c[1] + 82} 344V416Q${c[1] + 82} 446 ${c[1] + 112} 446H${c[2]}`, "plain"), many(c[2], 446, "l"), link(2, 446), many(c[3], 446, "l"),
]);

const usual = board("usual", 676, "What “my usual” means", [
  node(400, 100, 400, 72, "say", "“order my usual”"),
  node(430, 222, 340, 76, "dark", "Did you name a restaurant?"),
  node(430, 372, 340, 92, "dark", "Clear habit at this time?", "breakfast, lunch, snacks, dinner, late night"),
  node(40, 372, 310, 92, "leaf", "Usual from there", "“my usual from Dosa Co”", "l"),
  node(850, 372, 310, 92, "leaf", "Usual for this time", "say, your late-night order"),
  node(445, 522, 310, 72, "leaf", "Your overall usual"),
  node(850, 520, 310, 116, "rule", "Checked again today", "diet, allergens, open now, in range"),
  text(300, 226, 100, "yes", "tag"), text(620, 318, 100, "no", "tag"), text(770, 384, 76, "yes", "tag mid"), text(620, 474, 100, "no", "tag"),
  text(40, 522, 330, "Counted from your past orders, so there is nothing to guess.", "side"),
], [
  line("M600 172V214"), line("M430 260H255Q195 260 195 310V364"), line("M600 298V364"), line("M770 418H842"), line("M600 464V514"),
  line("M195 464V482Q195 500 215 500H400Q420 500 420 520V600Q420 620 440 620H842"), line("M755 558H842"), line("M1005 464V512"),
]);

const steps = [["Placed", "sent to the kitchen"], ["Accepted", "by the restaurant"], ["Cooking", "slowest dish decides"], ["On the way", "by distance"], ["Delivered", "enjoy"]];
const life = board("life", 330, "Order lifecycle", steps.map(([a, b], i) => node(40 + i * 230, i % 2 ? 214 : 96, 200, 76, i === 4 ? "say" : "leaf", a, b, i % 2 ? "l" : "r")), [
  line("M40 193H1160", "stem plain"), ...steps.map((_, i) => line(i % 2 ? `M${110 + i * 230} 193Q${140 + i * 230} 193 ${140 + i * 230} 214` : `M${110 + i * 230} 193Q${140 + i * 230} 193 ${140 + i * 230} 172`, "plain")),
]);

const css = `*{box-sizing:border-box;margin:0}body{background:#000;font-family:"Bricolage Grotesque",sans-serif;color:#e8f1ea;width:1200px}
section{position:relative;width:1200px;background:#0f1f18;overflow:hidden}svg{position:absolute;inset:0}
h1{position:absolute;left:40px;top:28px;font-size:38px;font-weight:800;letter-spacing:-.03em;line-height:1.1}
svg>path{fill:none;stroke:#b39a5b;stroke-width:4;stroke-linecap:round;stroke-linejoin:round}svg>path.red{stroke:#ff7b6e}svg>path.stem{stroke-width:7}
.n{position:absolute;display:flex;flex-direction:column;justify-content:center;padding:10px 20px;border-radius:34px 8px 34px 8px}.n.l{border-radius:8px 34px 8px 34px}
.n b{text-wrap:balance;font-size:23px;font-weight:700;line-height:1.15;letter-spacing:-.015em}.n span{font-size:17.5px;line-height:1.28;margin-top:4px;text-wrap:balance;color:#d3e6d8}
.leaf{background:#286b4a}.dark{background:#1b3529}.dark span{color:#a7bcb0}
.say{background:#f2b705;color:#1b1b17;border-radius:26px 26px 26px 6px}.say span{color:#4a3c08}
.rule{background:#3a1a17;box-shadow:inset 0 0 0 3px #ff7b6e}.rule span{color:#f3cfca}
.big{background:#2f7d55;justify-content:flex-start;padding-top:22px;border-radius:56px 10px 56px 10px}.big b{font-size:32px}.big span{line-height:1.65;font-size:19px;color:#e8f1ea}.wide{justify-content:center;padding-top:10px}.wide b{font-size:28px}.wide span{line-height:1.3}
.gate{background:#3a1a17;box-shadow:inset 0 0 0 3px #ff7b6e;border-radius:14px;align-items:center;padding:0}.gate b{writing-mode:vertical-rl;transform:rotate(180deg)}
.db{background:#f4f1e6;color:#1b1b17;border-radius:50%/22%;align-items:center;padding:0}.db b{font-size:20px}
.chit{background:#f4f1e6;color:#1b1b17;border-radius:3px;font-family:"IBM Plex Mono",monospace;justify-content:flex-start;padding:22px 22px}
.chit:before,.chit:after{content:"";position:absolute;left:0;right:0;height:7px;background:radial-gradient(circle at 7px 0,#0f1f18 5px,transparent 5.5px) 0 0/14px 7px}.chit:before{top:0}.chit:after{bottom:0;transform:scaleY(-1)}
.chit b{font-family:inherit;font-size:20px;font-weight:600;padding-bottom:8px;border-bottom:2px dashed #b9b4a2}.chit span{color:#1b1b17;font-size:17px}.chit i{display:flex;justify-content:space-between;font-style:normal;padding:3px 0}.chit u{text-decoration:none}.chit em{font-style:normal;color:#8a2d24;font-size:14px}
.tab{padding:8px 12px;border-radius:24px 6px 24px 6px}.tab b{font:600 17px "IBM Plex Mono",monospace;letter-spacing:-.03em}.tab span{font-size:15px;line-height:1.2}.tab.say{border-radius:22px 22px 22px 5px}
.t{position:absolute;font-size:18px;color:#a7bcb0;line-height:1.3}.lane{font-size:24px;font-weight:700;color:#f5c330}.foot,.side{font-size:20px;color:#c6d6cb}.tag{color:#f5c330;font-weight:700;font-size:20px}.mid{text-align:center}.small{font-size:16px}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2 });
await page.setContent(`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@400;700;800&family=IBM+Plex+Mono:wght@400;600&display=block"><style>${css}</style>${system}${order}${data}${usual}${life}`, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
for (const id of ["system", "order", "data", "usual", "life"]) await page.locator(`#${id}`).screenshot({ path: join(here, `${id}.png`) });
// a label that doesn't fit is a mistake, so say so
console.log("overflowing:", await page.locator(".n").evaluateAll((e) => e.filter((n) => n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1).map((n) => n.innerText.slice(0, 40))));
await browser.close();
