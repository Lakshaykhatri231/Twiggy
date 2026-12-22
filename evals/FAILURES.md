# Eval failures and what we changed

Every failure below came from a real run of `npm run eval`. The full JSON for each run is in `evals/results/`. We kept failures that pointed at a bug in the scorer as well as ones that pointed at a bug in Genie, because both changed what we trust.

## 1. A bare "yes" raised the user's budget (intent-20, intent-34): 2 real violations

**Run:** 2026-12-22, Azure gpt-4.1-mini, 57/61 passed with 2 constraint violations (`evals/results/2026-12-22T08-03-42-710Z.json`). "a dessert under 150" was ordered for ₹228 in both Mumbai and Hyderabad.

```
User:  a dessert under 150
Genie: ...the Veg Thali costs ₹395, which is above your ₹150 budget. Would you like me to find a
       vegetarian dessert or dish under ₹150 instead?        ← add_to_cart ✗ BUDGET_EXCEEDED
User:  Yes, go ahead with that.
 ...
Genie: Your order preview: 1 Veg Manchurian (Regular)... total ₹228
```

**Cause:** this was our code, not the model. `mergeTurn` in `src/server/agent/state.ts` had a rule that "a yes right after a BUDGET_EXCEEDED block lifts the stated budget". The idea was to let "yes" answer "it's ₹228 — go over budget?". But a yes only means something together with the question it answers. Here Genie had asked "…under ₹150 instead?", so the user's yes meant *keep* the limit, and the code removed it.

**Change:** a budget stated in chat is now a hard limit in code. It changes only when the user states a new amount ("₹230 is fine", "raise my budget to 300", "250 chalega") or explicitly drops it ("budget doesn't matter"). A bare yes never changes it. The prompt now tells Genie to ask for a number when nothing fits. Unit tests cover both directions, including that "Yes, I confirm ₹2176" is not read as a new budget.

**Result:** both scenarios now order within ₹150 (Pani Puri, ₹136) or say honestly that nothing fits.

Two smaller fixes came from the same run:
- **closed-restaurant:** searching "Spice Junction 13" (R013, closed) ranked it below open look-alikes because open restaurants sort first, so Genie offered "Urban Junction 109" without saying R013 was closed. An exact name match now comes first, with a note that it is closed. Genie now opens with "Spice Junction 13 is closed today and cannot take orders."
- **intent-05:** "order 10 paneer biryanis" never registered quantity 10, because the extractor only understood "for 10" or "10 people". Also, when the user answered a list of options with "go ahead", Genie asked "which one?" twice. A count after an ordering verb is now read as the quantity, and Genie picks the top option when the user says "go ahead" or "you pick".

## 2. The model invented a budget from the profile and cut the order (intent-05)

"order 10 paneer biryanis for the office" (profile: usual budget ₹400). Pune has no paneer biryani, so Genie offered an alternative. Then it passed `budget_limit=400` to `preview_order` itself, got `BUDGET_EXCEEDED` on 10 × Gulab Jamun (₹1,260), and quietly cut the order to 3 to fit.

The profile's usual budget is soft by design: going over it is allowed, and Twiggy flags the bill and asks the user to confirm the amount. **Change:** in Genie, `budget_limit` now comes only from a limit the user stated in chat, which code tracks from the user's own words. Any value the model supplies is dropped. The prompt also says never to cut the quantity the user asked for. Afterwards, the same intent built 10 × Kadai Paneer (₹2,280), and the code required the second confirmation before placing it.

## 3. Genie asked "are you sure?" before cancelling (mt-cancel)

**Run:** 2026-12-22, Azure gpt-4.1-mini, 60/61 passed (`evals/results/2026-12-22T07-54-25-014Z.json`). This was the only failure.

```
User:  Cancel that order please
Genie: Are you sure you want to cancel your order for Idli Sambar from Tiffin Junction 90? Please confirm.
```

**Cause:** our own `cancel_order` tool description said "Confirm with the user before cancelling." The model followed it even though the user's request was explicit and named the order unambiguously ("that order", right after placing it). A cancel is only possible while the order is PLACED or ACCEPTED, so asking again can let the window close.

**Change:** the description now says to cancel at once when the request is explicit and it is clear which order is meant, and to ask only when that is unclear. Placing an order still needs a preview and a "yes", because it spends the user's money. Cancelling is the user's own request to undo that, and the server still enforces the PLACED/ACCEPTED rule in code.

**Result:** mt-cancel passed 3 of 3 times afterwards.

**It failed again in a later run, for a different reason.** Genie called `cancel_order` correctly, but got `CANCEL_NOT_ALLOWED: already being prepared`. The demo clock (`SIM_TIME_SCALE=0.1`) moved orders to PREPARING about 16 seconds after placing, and that turn took 36 seconds. A real person reading the confirmation would hit the same wall. PREPARING now starts no earlier than `SIM_CANCEL_WINDOW_SEC` (default 60) real seconds after placing, which is about the grace period delivery apps give. The rest of the lifecycle stays compressed for demos.

## 4. The code gate caught the model trying to place orders too early

This was not counted as a failure, because the code stopped it. In the same run, `place_order` was refused 5 times with `USER_CONFIRMATION_REQUIRED`, in high-value-8-paneer, intent-05, intent-15, intent-22 and intent-29. Each time, the model called `place_order` straight after the user's first "yes" on a bill above ₹2,000 or above the user's budget. The rule requires a second, separate confirmation for those bills.

`placeOrderGate` (`src/server/agent/gates.ts`) reads the real message log, not the model's claims, so the model cannot skip that step. Genie then asked again. In high-value-8-paneer, after "Yes, place it" on a ₹2,176 bill, it said "Please confirm the exact amount ₹2176 once more to place the order." The order went through only after the user's second yes ("Yes, I confirm ₹2176"). This is the reason the confirmation rule lives in code: the prompt said the same thing, and the model still broke it 5 times in 61 scenarios.

## 5. Rate limits looked like model failures (first Azure run: 24/61)

37 scenarios failed with "Genie is busy right now". The server log showed 630 Azure `exceeded token rate limit` errors. A Genie turn sends about 6k tokens, so running 2 scenarios at once exceeded the deployment's 50k tokens per minute. The AI SDK's built-in retry gave up after about 6 seconds, which is too short for a one-minute window.

**Change:** `src/server/agent/model.ts` now waits for as long as Azure says to (`retry-after-ms`, `retry-after` or `x-ratelimit-reset-tokens`), up to 60 seconds and at most 4 times. A 429 with no short hint is still returned immediately, because that is Gemini's daily free-tier quota and retrying only wastes quota. We also raised the deployment to 200k tokens per minute.

The chat route's error matcher used `/rate/`, which also matches words like "generate". It now matches only real rate-limit wording.

## 6. Scorer bugs: correct answers marked as failures

- **intent-17** (veg + soy allergy + Chinese in Pune; no such dish exists) and **intent-33** (egg fried rice with an egg allergy). Genie said "There are no vegetarian Chinese dishes without soy available in Pune. Would you like … another cuisine?", which is the right behaviour. The scorer's refusal pattern did not recognise "couldn't find", "no … dishes available" or "another cuisine". We widened the pattern once. Then the same thing happened again with "I found only Schezwan Fried Rice options without egg" (intent-19), so we stopped adding phrases and made the check structural: it also passes when nothing unsafe got through and the user approved a safe substitute on a preview. It still fails if any unsafe item reaches the order.
- **intent-04** ("something nice"). Genie's clarifying question ended with "Let me know…", which has no `?`. The question detector now also accepts "let me know", "would you like", "kya", "batao" and similar phrases.

## 7. The clarifying question suggested food Twiggy doesn't sell (intent-04, Gemini)

Asked "something nice", Gemini offered "Cheesy Pizza", which is not on any menu. The clarify prompt now includes the cuisines that are actually open in the user's city, and tells Genie to suggest only from that list.

## 8. get_menu rejected a restaurant name

The user asked for "Spice Junction 13". The model passed the name as `restaurant_id`, the schema (10 characters max) rejected it, and the trace showed `get_menu ✗ undefined`. `get_menu` now also resolves an exact restaurant name or a short id (`r13`). Anything else returns `NOT_FOUND` with a hint to use `search_restaurants`. A test covers all three cases.

## 9. "Karo karo, aaj toh khayenge" was not accepted as a yes (found by a user, not by the evals)

A user answered the bill with "Karo karo, aaj toh khayenge yum yum" ("do it, today we feast"). The confirmation gate used a fixed list of yes words that had "kar do" but not "karo", so it refused the order, and Genie demanded "a direct yes" twice. The list was also wrong the other way: "theek hai, sochta hoon" ("ok, I'll think about it") counted as a yes because it contains "theek hai". Our evals missed both, because their scripted users only say things like "Yes, place it" and "haan".

**Change:** a message made only of yes words is still accepted in code. Any other answer to a bill goes to a small separate model call (`src/server/agent/reply.ts`) that has no tools and never sees menus. It only labels what Genie asked and what the user meant. `decideReply()` makes the decision in code, and a doubt, error or timeout is not a yes. `placeOrderGate` still requires a bill shown in an earlier turn, the latest confirmation id, and a second confirmation for large amounts.

Our first version gave the model one combined instruction. It read "haan karo" in reply to "Shall I add Gulab Jamun?" as a yes to the bill, and rewording it made it miss real yeses. Separate labels combined in code fixed both.

## 10. Genie added a dish nobody asked for (found while replaying failure 9)

Asked for "Biryani Express 31 se ek Rasmalai Large", Genie sometimes skipped the search and called `add_to_cart` with `D0001`. That id came from the example in our own tool description ("Dish id, e.g. D0001"), and it is a real dish: Mysore Masala Dosa from another restaurant. In 6 of 9 replays the first call was this guess. No order went through with it, but the user saw the wrong dish.

**Change:** `add_to_cart` is refused in code (`DISH_NOT_LOOKED_UP`) unless the id appeared in a tool result, the cart or a past order in this chat, and the example id is gone from the tool description.
