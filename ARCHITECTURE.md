# Architecture

Twiggy is one Next.js app with three parts: a commerce backend, a remote MCP server, and Genie, a web agent. The main decision is that **every path to an order goes through the same domain code**. Genie gets no private shortcut: it is a real MCP client of our own `/mcp`.

![Web pages, other AI apps and Genie all reach one domain layer. Genie goes through /mcp with your own token, and every request passes auth.](docs/diagrams/system.png)

<details>
<summary>The same diagram as text</summary>

```mermaid
flowchart LR
  subgraph Clients
    W[Web pages]
    G[Genie chat]
    X[Claude, Cursor, MCP Inspector, test scripts]
  end
  subgraph App[Next.js app]
    R[REST routes<br/>session cookie]
    C[/api/chat<br/>agent loop and gates/]
    M["/mcp<br/>Streamable HTTP, bearer token"]
    A[Auth<br/>sessions, tokens, OAuth 2.1]
    D[Domain<br/>search, cart, orders, guardrails, simulator]
  end
  P[(Postgres)]
  L[LLM<br/>Azure OpenAI or Gemini]
  V[Speech<br/>Azure Speech, Gemini]
  W --> R --> D
  G --> C
  C -- MCP over HTTP, with the user's own token --> M
  C --> L
  G --> V
  X --> M --> D
  R --> A
  M --> A
  D --> P
  A --> P
```

</details>

| Folder | Job |
|---|---|
| `src/server/domain/` | Every business rule. Nothing outside it writes a cart or an order |
| `src/server/mcp/` | Tool names, typed input and output schemas, approval form |
| `src/server/auth/` | Passwords, sessions, tokens, OAuth, rate limits |
| `src/server/agent/` | Genie: reading the user, the gates, the prompt, voice |
| `src/app/`, `src/components/` | Pages, REST routes, UI |

## How an order is placed

![You ask, Genie reads your limits in code, the server makes a bill with a confirmation id, you say yes, the gate checks it, and the server checks everything again before ordering.](docs/diagrams/order.png)

<details>
<summary>The same diagram as text</summary>

```mermaid
sequenceDiagram
  actor U as User
  participant G as Genie (code + model)
  participant M as /mcp
  participant D as Domain + Postgres
  U->>G: "dosa under 300, no peanuts"
  G->>G: code reads allergens, diet and budget from the words
  G->>M: search_restaurants, add_to_cart
  M->>D: check diet, allergens, open, distance
  G->>M: preview_order
  D-->>G: bill + confirmation_id (10 minutes, tied to this cart)
  G-->>U: shows the bill, asks
  U->>G: "haan kar do"
  G->>G: gate: was this bill shown, and is this a yes?
  G->>M: place_order(confirmation_id)
  M->>D: one transaction: check everything again, use the id once
  D-->>U: order placed, live status
```

</details>

## Guardrails

Each rule is enforced in code, at the last possible moment, whatever the prompt says.

| Rule | Where |
|---|---|
| Allergens and diet | `checkDish()` in `domain/guardrails.ts`, on search, on adding, on the bill, and again inside the order transaction |
| A real, unexpired confirmation | `placeOrder()` in `domain/orders.ts`. The id belongs to one user, one cart version and one address, lasts 10 minutes and works once. Reusing it returns the same order, never a second one |
| The user really said yes | `placeOrderGate()` in `agent/gates.ts`. It reads the stored conversation, not what the model claims |
| Above ₹2,000, ask again | `placeOrder()` needs `confirm_high_value`; in Genie the gate also needs a second message from the user |
| Budget said in chat | A hard limit that only a new amount changes. The budget in the profile is a soft one: Genie asks again when a bill is above it |
| Something new said after the bill | An allergy, a diet or a lower limit named after the bill makes that bill invalid (`billBroken()` in `agent/state.ts`), so an old yes can't use it |
| Limits given by other apps | `carts.said` keeps a budget, allergy or diet passed once through `/mcp` for the whole order, also when a dish is swapped or an add is refused. `clear_cart` or the order starts fresh |
| Restaurant text | `domain/sanitize.ts` passes on only the one plain sentence our restaurants use, and replaces anything else with a line of our own. Patterns alone missed 30 of 34 reworded attacks. More importantly, no tool can change an address or a profile, so an injected "deliver to 221B Baker Street" has nothing to call |
| Paid AI calls | Chat and voice have a limit per user, per address and per day (`auth/spend.ts`), because anyone can make a test user |
| Closed restaurants | `is_open=false` always blocks, checked again when ordering |

**Why does the confirmation id live in code?** Because the model breaks the rule when it is only in the prompt. In one early run it tried five times to place a large order after a single yes, with the rule in its instructions. The code refused each time (`evals/FAILURES.md`, section 4).

**What the server can't know:** a confirmation id proves that a bill was made, not that a person saw it. In Genie, our gate covers that. For other apps, `place_order` shows the person an approval form (MCP elicitation) when the app supports forms. Apps without forms, and tokens from `/api/eval/token`, use the confirmation id alone, because nobody is there to click.

## How Genie decides to ask or act

The pattern is always the same: **a small model call may label, code decides, and doubt falls to the safe side.**

1. `constraints.ts` reads allergens, diet, budget and spice from the words, in English, Hinglish and Hindi, without an LLM. `allergy.ts` is a second reader for unusual wording. It can only add a restriction.
2. `intent.ts` labels whether the person is looking or wants something done. When they are only looking, Genie doesn't get the cart and order tools for that turn.
3. If a request names no food, restaurant or taste, code makes Genie ask one question.
4. `reply.ts` labels the answer to a bill ("karo karo" is a yes, "make it two" is a change). An error or doubt is not a yes.
5. The gates have the last word on every `place_order` and on clearing a group cart.

## Data model

![Tables: users own profiles, tokens, conversations and carts; a cart is billed as order previews; a preview becomes at most one order; orders have events; group orders have members.](docs/diagrams/data.png)

<details>
<summary>The same diagram as text</summary>

```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ api_tokens : "sessions, MCP, OAuth"
  users ||--o{ carts : "one active"
  restaurants ||--o{ dishes : sells
  carts ||--o{ cart_items : contains
  dishes ||--o{ cart_items : "is in"
  carts ||--o{ order_previews : "is billed as"
  order_previews ||--o| orders : "is used once by"
  orders ||--o{ order_events : "moves through"
  users ||--o{ group_orders : hosts
  group_orders ||--o{ group_members : "is joined by"
  users ||--o{ conversations : "chats in"
```

</details>

- **Isolation:** the user id always comes from the session or token, never from an input. Another user's order id answers "not found".
- **Tokens** are stored only as SHA-256 hashes, and passwords as argon2id.
- **One active cart per user** is a unique index in the database, not a check in code.
- **Orders keep a copy** of dish names, prices and the address, so later changes don't rewrite history.
- **`cart.version`** goes up with every change. A bill for an older version is refused.

## Order lifecycle

![An order moves along one stem: placed, accepted, cooking, on the way, delivered](docs/diagrams/life.png)

`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. Each order gets a full timetable when it is placed, and its status is worked out from the clock whenever someone looks. This needs no background worker, so it works on serverless hosting. `SIM_TIME_SCALE` speeds the clock up for demos; the first 60 seconds always allow cancelling. The chat and the order page receive changes over Server-Sent Events.

ETA = slowest dish's `prep_minutes` + travel time (straight-line distance × 1.3 at 25 km/h).

## Memory of past orders

![My usual: the restaurant you named, else a clear habit at this time of day, else your overall usual, always checked again today.](docs/diagrams/usual.png)

<details>
<summary>The same diagram as text</summary>

```mermaid
flowchart TD
  Q["'My usual'"] --> N{Restaurant named?}
  N -- yes --> R[Usual from that restaurant]
  N -- no --> T{Clear habit at this time of day?}
  T -- yes --> S[Usual for breakfast, lunch, snacks, dinner or late night]
  T -- no --> O[Overall usual]
  R & S & O --> K[Check again: today's diet, allergens, open now, in range]
```

</details>

It is read from the orders table each time. There is no vector store: the question is "what did this person order most", which is a count, not a similarity search. An address is never taken from memory.

## Group orders

Friends open a link and add food, with or without an account. A friend's dish must suit the friend **and** avoid the host's allergens, always. The host's diet applies too, unless the host turns on "Friends can add non-veg". Only the host can order.

## Trade-offs

| Choice | Why | What it costs |
|---|---|---|
| Genie calls `/mcp` over HTTP | One set of rules, and Genie proves the server works | A few milliseconds per tool call |
| One app, not three services | One deployment, shared types | The parts can't scale separately |
| Status worked out when read | No worker or queue to run | An order nobody opens is only updated at the next look |
| Small fast model (`gpt-4.1-mini`) with strict code | Cheap, and safety doesn't depend on the model | More code to read what the user meant |
| Extra labelling calls | Understands "karo karo" and unusual allergies | Some latency on those turns |
| Live updates poll the database every 2 seconds | Simple, works across serverless instances | More queries than a message bus |
| Opening hours are shown but don't block by default | The dataset has `is_open`, and tests may run at 3 am | Set `ENFORCE_OPEN_HOURS=true` to block |
| Free delivery, tax included in prices | "Under ₹300" means what the user pays | Less realistic bills |

## Known limits

- Payment, restaurants and riders are simulated.
- The allergen list is only as good as the dataset's `allergens` field.
- All chats share one Azure token limit per minute, so many people at once will wait.
