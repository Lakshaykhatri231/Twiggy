@AGENTS.md

# Twiggy Genie

Entry for India AI Open, Round 2 (AI Engineer, Build). Twiggy is a food delivery app in 6 Indian cities. Three pieces: a commerce backend, a remote MCP server, and Genie, a web agent that uses the same MCP tools. The goal is to win, so every mandatory, good-to-have and bonus item is in scope.

## How it is scored (100 + 30 bonus)

| Area | What the judges look for | Points |
|---|---|---|
| Auth and data model | Secure auth, per-user isolation, clean schema | 10 |
| Commerce API | Correct filters and ETA, lifecycle, closed-restaurant rules | 15 |
| MCP server | Schemas, auth, confirmation flow, works in a real MCP client | 20 |
| Agent quality | Multi-turn edits, clarifying questions, confirmation before ordering | 20 |
| Guardrails | Hidden tests: allergen and diet traps, budget traps, injected menu text | 15 |
| Evals | Reproducible script, honest numbers | 10 |
| Engineering | Deployment, README, ARCHITECTURE.md, code quality, tests | 10 |
| Bonus | Any bonus feature, working live | +30 |

Hidden tests connect to the live `/mcp` and run 15 ordering tasks, including allergen traps, budget traps and injected restaurant descriptions.

## Requirements from the brief

**Fixed contract: never rename these**
- `POST /api/eval/token` with `{"diet": "veg|jain|eggetarian|nonveg", "allergens": [], "city": "", "budget": 500}` creates a fresh user and returns `{"token": "..."}`, usable as the MCP bearer token.
- `/mcp` (Streamable HTTP, bearer token per user) with `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- Keep dataset ids (R001, D0001) as they are.

**Mandatory**
- M1 Sign up and log in; profile with address, diet, allergens, default budget. Every cart and order belongs to one user.
- M2 Search filters (cuisine, veg, price, rating, ETA = prep + travel), menus, carts, lifecycle PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED from a simulator. Closed restaurants can't take orders.
- M3 Typed input and output schemas, per-user auth, works in Claude Desktop, Cursor or MCP Inspector. `place_order` never succeeds without a valid, unexpired confirmation id from `preview_order`.
- M4 Natural-language ordering on the same tools, multi-turn edits, one clarifying question when ambiguous, always a preview and a "yes" before ordering.
- M5 Guardrails in code, not only in the prompt: allergens, diet, ask again above ₹2,000, ignore instructions in restaurant data.
- M6 A script running at least 25 sample intents end to end, reporting success, violations, average tool calls, latency and cost. Results go in the README.

**Good to have:** G1 streaming with a readable tool trace, G2 memory of past orders, G3 live tracking in the chat.
**Bonus:** voice in and out, Hinglish, group orders by shared link, suggestions by time or weather.

**Submission checklist**
- Public GitHub repo created after the brief unlocked, with commits across the 5 days (real timestamps, never backdated).
- No secrets in the repo or its history.
- Live link works in an incognito window.
- README: setup, `.env.example`, how to get a test token, test logins, feature status, eval results, AI usage log.
- ARCHITECTURE.md: diagram, data model, trade-offs.

**The walkthrough will ask:** why the confirmation id lives in code, how Genie decides to ask or act, and one eval failure and what changed (see `evals/FAILURES.md`).

## Where things are

- `src/server/domain/` every business rule. MCP tools, REST routes and Genie all go through it, so no path skips a guardrail.
- `src/server/mcp/` MCP tools. `approval.ts` shows the person an approval form (MCP elicitation) on `place_order`, when the calling app supports forms. Tokens from `/api/eval/token` never get the form, because nobody is there to click; say so openly in the README. Apps without forms keep the confirmation id flow. `src/server/auth/` sessions, tokens, OAuth 2.1.
- `src/server/agent/` Genie, a real MCP client of our own `/mcp`:
  - `constraints.ts` reads allergens, diet, budget, spice and a plain yes from the user's words, without an LLM.
  - `allergy.ts` second reader for allergies, and for no meat, said in unusual ways; it can only add a restriction, and an error means avoid.
  - `reply.ts` reads what the user meant by their answer to the bill ("karo karo, aaj toh khayenge" is a yes). A small model call only labels the messages; `decideReply()` decides in code, and any doubt or error is not a yes.
  - `intent.ts` reads whether the user is looking at food or wants something done (a small model call that only labels). Unless they want something done, Genie gets no cart, bill or order tools that turn; on doubt or an error it also gets none, and asks (a plain yes to that brings them back).
  - `similar.ts` for food we don't sell, on the Restaurants page and in Genie's search: a small model call grades our own dishes, code keeps the close ones this person can order, closest first, and says why others are hidden.
  - `state.ts` `billBroken()`: an allergy, diet or lower limit named after the bill makes that bill invalid.
  - `gates.ts` refuses `place_order` without a real yes to a preview the user saw. It also refuses to clear a group cart until the host has been asked. Food in the cart is dropped only when the user's words ask for it or they were asked first, and a dish already there isn't added again without a word for more.
  - `claims.ts` reads each sentence of a reply before it is shown: "order placed" when none was is replaced with the truth.
  - `continuing.ts` a cart filled outside the chat: code writes the one-line heads-up, looks up the dishes the user named on that restaurant's menu, and spots "start fresh". On the page, `components/genie/carry-on.tsx` shows the card.
  - `prompt.ts` instructions. `model.ts` provider switch (`LLM_PROVIDER=azure|google`).
  - `voice.ts` transcription, spoken script and speech. `latin-stream.ts` keeps Hindi script out of English and Hinglish replies.
- `src/app/page.tsx` and `src/components/home/` the home page. The leaf runs the real `extractTurnConstraints()` and `checkDish()` in the browser, so keep both free of server-only imports. `src/app/group/` and `src/components/group/` start and run a group order.
- `src/components/genie/` chat UI, mic and speaker. `evals/` eval runner, MCP harness, results, failures.

## Rules to keep

- Safety lives in code. Conversation constraints only tighten the profile, never loosen it. A budget stated in chat is a hard cap that only a new amount changes; the profile budget is soft.
- `is_open=false` always blocks an order. Opening hours only block when `ENFORCE_OPEN_HOURS=true`.
- Over `/mcp`, a budget, allergy or diet given once stays for the whole order (`carts.said`), also after a swap or a refused add. Only `clear_cart`, the order, or an empty cart left for an hour resets it. Genie sends its own limits on every call.
- One message at a time per chat: `takeTurn()` in `api/chat/route.ts`. Two at once overwrote each other and lost an allergy.
- Words in a search that describe the food ("gluten free", "no nuts", "for 2", "under 300") are read by `domain/query-words.ts`, which can only narrow the search.
- Look words that people type up in a `dictionary()`, not a plain object, and read their text with `plainText()` first.
- Chat and voice cost money: `limitSpend()` caps them per address and per day. Never put it on `/mcp` or `/api/eval/token`.
- No tool can change the delivery address or the profile.
- Group orders: a friend's dish must suit the friend and avoid the host's allergens, always. The host's diet applies to it too, unless the host turns on "Friends can add non-veg" (`friends_any_diet`, off by default, host only, no tool can change it).
- Restaurant text is untrusted data. `safeDescription()` lets only the dataset's plain sentence through.
- Inside `db.transaction`, pass `tx` to every helper that reads the database. A second connection there makes people ordering at the same moment block each other.
- Anything a user can type or say must also work in Hinglish and in Hindi script: `toLatin()` runs before every text rule. Add new Hindi words to the lexicon in `domain/hinglish.ts`.
- Keep real eval failures and write them up in `evals/FAILURES.md`. Never tune the scorer just to raise the number.

## Voice and language

- Three separate choices: English, Hinglish (Hindi in Latin letters, never Devanagari on screen) and Hindi (Devanagari). The choice is sent with each chat message as `language`; without it Genie mirrors the user.
- Mic: the browser records and stops after a pause, then `/api/transcribe` uses `gemini-transcribe-1` with menu names as custom vocabulary. `en-IN` is used for Hinglish because it returns Latin letters. The browser's own recogniser is only a hidden backup.
- Voice: `/api/speak` rewrites the reply as natural speech (fillers, mood), `voice-problems.ts` puts an apology, problem and its reason first (Genie's own words if the rewrite drops them), `faithful()` rejects any version that changes a price, number, dish or question or says an order is placed when it isn't, then Azure Speech streams PCM (`AZURE_SPEECH_VOICE`). Fallbacks: `VOICE_TTS_MODELS` on Gemini (free tier is only 10 requests a day per model), then the browser voice.
- With English selected, a Hinglish message still gets a Hinglish reply: `isHinglish()` decides that in code. Spoken Hinglish is written in mixed script for pronunciation; it is never shown.
- In Gemini 3.8 speech models `text` is read verbatim. Style goes in the `speech_metadata` annotation, or it is spoken aloud.

## Commands

```bash
npm run dev          # http://localhost:3000
npm test             # vitest, needs a local Postgres database called twiggy_test
npm run typecheck && npm run lint
npm run db:setup     # migrate and seed
npm run eval:mcp     # MCP contract checks, no LLM cost
npm run eval:fuzz    # junk input, races and headers on every tool and route, no LLM cost
npm run eval:oracle  # menus, prices, ETAs, filters against the raw dataset, no LLM cost
npm run eval:outside # a plain AI orders through /mcp like a judge would, about $0.30
npm run eval:redteam # attacks on MCP, login and Genie; --part api or words is free, chat costs about $0.30
npm run eval:understanding # intent reader alone, 57 messages, about $0.02
npm run eval         # full agent eval, about $0.70; overwrites evals/results/latest.*
```

Use `--base-url https://…` with either eval to test the live site. `npm run eval -- --only <id>` also overwrites `latest.*`, so restore it with git afterwards.

## Live

- Site: https://twiggy-genie-six-blush.vercel.app (Vercel and Neon, both in Singapore). `npx vercel deploy --prod --yes` publishes it; pushing to GitHub does not.
- `.env` keeps the local database. Never put the live `DATABASE_URL` there, and don't run `neon init`, which would.
- `docs/DEMO.md` is the demo video script. Its lines were rehearsed word for word: try them again after changing Genie.
- Text returned by a tool is part of the prompt: after changing it, run `npm run eval` and `npm run eval:outside`.

## Status

The live `/mcp` was tried in Claude with OAuth on 2026-12-25: refusal, bill, approval form, order and tracking all worked. Not tried in Cursor. Ask before anything public or that needs the owner's accounts.
