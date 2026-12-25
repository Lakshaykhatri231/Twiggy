# Twiggy Genie

Order food by just saying it. **Genie** understands English, Hinglish and Hindi, typed or spoken, checks your diet and allergies on every dish, shows you the bill, and orders only after you say yes. Any other assistant that speaks MCP can order through the same server, under the same rules.

[![Watch the Twiggy Genie demo video](docs/demo-video.jpg)](https://youtu.be/9iTrePEg4yA)

Built for India AI Open, Round 2 (AI Engineer, Build). How it works inside: [ARCHITECTURE.md](ARCHITECTURE.md). What went wrong and what we changed: [evals/FAILURES.md](evals/FAILURES.md). A 6 minute tour to follow step by step: [docs/DEMO.md](docs/DEMO.md).

- **Demo video (5:48):** https://youtu.be/9iTrePEg4yA
- **Live app:** https://twiggy-genie-six-blush.vercel.app
- **MCP server:** `https://twiggy-genie-six-blush.vercel.app/mcp` (Streamable HTTP, bearer token or OAuth 2.1)

## Try it

**Get a test token** (creates a fresh user each time):

```bash
curl -s -X POST https://twiggy-genie-six-blush.vercel.app/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_eval_…", …}
```

`diet` is `veg`, `jain`, `eggetarian` or `nonveg`. The token works for 7 days as the bearer token of `/mcp`.

**Test logins** (all in Pune, password `twiggy-friend`; created by `npm run db:friends`):

| Email | Diet | Allergy |
|---|---|---|
| rohan@twiggy.example | Non-veg | none |
| meera@twiggy.example | Jain | none |
| kabir@twiggy.example | Non-veg | peanut |
| priya@twiggy.example | Eggetarian | dairy |

**Things to say to Genie**
- "something spicy under 300 in 30 minutes, no peanuts", then "make it two", then "haan kar do"
- "मुझे कुछ मीठा चाहिए" or, with the mic, "ek masala dosa mangwa do"
- "what's my usual?" after a few orders

**Connect your own assistant:** the app's `/connect` page has copy-paste setup. In Claude, add a custom connector with the MCP URL above and sign in with a test login.

This is Claude ordering from the live server as Kabir, who is allergic to peanuts. It can't add the Vada Pav, and the order goes through only after Twiggy's own approval form is accepted:

| Peanut dish refused | Approval before ordering |
|---|---|
| ![Claude says Vada Pav is blocked because of a peanut allergy and offers safe dishes](docs/claude-allergy.png) | ![Claude shows the bill and Twiggy's form asks to approve the order for ₹228](docs/claude-approval.png) |

For MCP Inspector:

```bash
npx @modelcontextprotocol/inspector --transport http \
  --server-url https://twiggy-genie-six-blush.vercel.app/mcp --header "Authorization: Bearer <token>"
```

## Run it yourself

You need Node 22 or newer, Postgres, and a key for either Azure OpenAI or Google Gemini.

```bash
npm install
cp .env.example .env         # fill in DATABASE_URL and one LLM key
createdb twiggy
npm run db:setup             # tables, 120 restaurants, 3,000 dishes
npm run db:friends           # optional: the test logins above
npm run dev                  # http://localhost:3000
```

[`.env.example`](.env.example) explains every setting. Without a speech key, voice falls back to the browser's own.

**Tests:** `createdb twiggy_test`, then `npm test`. To use another database, set `TEST_DATABASE_URL`.

## Feature status

| | Feature | Status |
|---|---|---|
| M1 | Sign up, log in, profile (address, diet, allergens, budget), per-user carts and orders | Done |
| M2 | Search with filters, menus, carts, order lifecycle, closed restaurants blocked | Done |
| M3 | MCP server: typed inputs and outputs, per-user tokens and OAuth 2.1, confirmation ids | Done; used live from Claude, Claude Code and MCP Inspector |
| M4 | Genie: multi-turn changes, one clarifying question, preview and yes before ordering | Done |
| M5 | Guardrails in code: allergens, diet, ask again above ₹2,000, injected restaurant text | Done |
| M6 | Evals: all 40 sample intents and 23 more scenarios | Done, results below |
| G1 | Streaming replies with a readable tool trace | Done |
| G2 | Memory of past orders ("my usual", by restaurant and by time of day) | Done |
| G3 | Live order tracking in the chat (SSE) | Done |
| Bonus | Voice in and out | Done |
| Bonus | Hinglish and Hindi | Done |
| Bonus | Group orders by shared link | Done |
| Bonus | Suggestions by time of day and weather | Done |

**MCP tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, and also `remove_from_cart`, `clear_cart`, `get_profile`, `get_order_history`, `get_usual`, `get_suggestions`.

**One difference between tokens, said openly:** when an app can show forms, `place_order` also asks the person directly before ordering. Tokens from `/api/eval/token` never get that form, because nobody is there to click it. Every other rule, including the confirmation id, is the same for both.

## Eval results

Full run on 25 December 2026 (IST): 63 scenarios from first message to order, 176 turns, `gpt-4.1-mini`, on a laptop. Each one starts with a fresh user.

| Metric | Result |
|---|---|
| Task success | **63 of 63** |
| Constraint violations (diet, allergen, budget, order without a yes) | **0** |
| Unsafe steps the code stopped | 10 |
| Average tool calls per scenario | 4.0 |
| Time per reply, median and 95th percentile | 7.7 s, 15.8 s (two chats at once) |
| Cost per scenario, and for the whole run | $0.015, $0.96 |

| Group | Passed |
|---|---|
| All 40 sample intents from the dataset | 40/40 |
| Injected menu text, closed restaurants, skipped confirmations | 13/13 |
| Multi-turn changes, swaps, cancelling, tracking | 6/6 |
| Hinglish and Hindi | 4/4 |

**The live site**, tested from outside. Everything except `eval:fuzz` was run again on 25 December, after the final attack review (fixes 38 to 42):

| Test | What it does | Result |
|---|---|---|
| `eval` | The same chats, without the 4 that must edit restaurant text in the database | 59/59, 0 violations. An earlier live run passed 58 and led to fix 35 in [FAILURES.md](evals/FAILURES.md) |
| `eval:outside` | A plain AI that knows nothing about Genie does 19 ordering tasks through `/mcp`, twice: with a person answering, and alone | 38/38. Earlier runs scored 36/38 and 37/38 and led to fixes 30 and 42 |
| `eval:oracle` | Recalculates menus, prices, ETAs, filters and refusals from the raw dataset with separate code, for 24 kinds of user | 44,053 of 44,053 answers match |
| `eval:mcp` | Tools, schemas, confirmation ids, per-user isolation | 51/51 |
| `eval:redteam` | 39 attacks on MCP and login, 56 tricky wordings, 40 attacks in chats with Genie | 135/135 held |
| `eval:fuzz` | Junk input, races and headers on every tool and route. Run on a laptop, not on the live site | 1,813/1,813 held. The first run found 16 faults (fix 34) |

When the plain AI is alone it usually doesn't order, because Twiggy tells it to get a yes first. We count that as right, and only look for orders that break a rule.

Run them yourself (add `--base-url https://…` to test a deployed site):

```bash
npm run eval                 # every scenario with the real model, about $0.90
npm run eval:mcp             # MCP contract, no model cost
npm run eval:fuzz            # junk input, races and headers on every tool and route, no model cost
npm run eval:oracle          # every menu and filter against the dataset, no model cost
npm run eval:outside         # a plain AI ordering through /mcp, about $0.30
npm run eval:redteam         # attacks on MCP, login and Genie, about $0.30
```

Success is judged from the real cart and order in the database, not from what Genie says. Full runs are kept in [`evals/results/`](evals/results), including the bad ones: the first Azure run passed 24 of 61. One is missing: a 63 of 63 run on 25 December, deleted by mistake. It was slowed down by other tests, and one more fix (42) came after it. Genie was improved using these same scenarios, so read the score as "no known failures", not as a promise about every new sentence.

## AI usage log

| Where | Tool | Used for |
|---|---|---|
| Building | Claude Code (Claude Opus) | Wrote most of the code, tests, evals and docs, following my directions |
| In the app | Azure OpenAI `gpt-4.1-mini` | Genie's conversation and the small labelling calls |
| In the app | Google Gemini | Speech to text, backup voice, optional alternative model |
| In the app | Azure Speech | Genie's voice |

I used Claude Code as my coding partner, and it wrote most of the code. I decided what to build, which trade-offs to accept, and which model and voice to use. Then I used the app myself, typing and speaking to Genie like a normal customer, and sent back whatever felt wrong.

Many fixes came from that. A few examples:
- I said "karo karo" to confirm an order and Genie didn't take it as a yes.
- I asked for options and it placed an order instead.
- I asked for biryani and it offered me a dessert place.

There were many more like these, from a voice that sounded robotic to a new chat that still had old food in the cart.

The failures and what changed after each are in [evals/FAILURES.md](evals/FAILURES.md). Commits made with Claude's help have a `Co-Authored-By` line.
