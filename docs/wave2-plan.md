# Scit Scat — Wave 2 Plan

The plan for the three improvements in [wave2-goals.md](wave2-goals.md): tap a pile to take its card, an Instructions page, and table chat. Each is a separate step that ships on its own (a tagged release, see the [runbook](runbook.md)), in this order:

| Step | What                      | Size   | Why this order                                                                           |
| ---- | ------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| W1   | Tap a pile to take a card | Small  | Web only, no server change. Players feel it straight away.                               |
| W2   | Instructions page         | Medium | Mostly writing. Goes after W1 so it can describe the new way of taking cards.            |
| W4   | Scit Scat on the draw     | Small  | Added later (goal 4). A rules change in the engine, released before chat.                |
| W3   | Table chat                | Larger | The only step touching the server, the protocol and the privacy policy. Its own release. |

Nothing here changes the game rules or decision 24: chat is saved and broadcast by the one server process, like game updates.

## W1: Tap a pile to take its card

**Goal:** the Take buttons go. On your turn you tap the card you want: the face-down unplayed pile, or the face-up discard. A short prompt in the table area says what to do.

- **The piles become the buttons.** On your turn (when taking a card is allowed), both pile cards turn into buttons. They keep today's accessible names ("Take unplayed card", "Take discard (7♥)"), so screen readers and the browser tests carry on working. Otherwise they're plain pictures, as now.
- **"Yellow border = you can tap this."** Selectable cards get a yellow border and a soft glow (no animation for people who've asked their phone for reduced motion). The same style is used for your hand when you're choosing a discard, so it means one thing everywhere. The card you've picked to throw away keeps its own, stronger "selected" look.
- **One tap takes the card** (Q1). Taking is like reaching for a card at a real table: immediate. Throwing away keeps its two steps, since that's the one people want to think about. A confirm step can be added later if people mis-tap.
- **The prompt moves to the table area.** Under the piles, on your turn: "Select a card or knock", or "Select a card" once someone has knocked (only one knock per round). The prompt above your hand stops repeating it, and still says whose turn it is and when to choose a discard.
- **Empty discard pile** (rare, right after a reshuffle): just the unplayed pile is tappable.
- **Space:** the two Take buttons and their gap go, so the table area is noticeably shorter on phones.

**Tests:**

- Component tests for the piles: not tappable when it isn't your turn; both tappable when it is; tapping calls the right move; the discard isn't tappable when empty; the prompt reads right with and without a knock.
- The browser tests already find "Take unplayed card" by name, so they need only small changes. Screenshots reviewed at 412px and 360px wide.

## W2: Instructions page

**Goal:** a friendly "How to play" page, quick to read, with the fine print saved for an FAQ at the bottom. One static page, opened in a new tab from everywhere in the app.

- **One static page,** `apps/web/public/instructions.html`, styled like the privacy and terms pages (no scripts, so it fits the strict security policy). Card suits shown in colour, with a couple of tiny worked examples of scoring.
- **Contents, in this order:**
  1. **Quick start:** five steps from sign-in to your first turn.
  2. **The goal:** keep your chips; the last player with chips (or on Grace) wins the pot.
  3. **A round:** the deal, then on your turn take one card (face-down or face-up) and throw one away, or knock.
  4. **Scoring:** add up cards of one suit. Picture cards 10, Ace 11. Two short examples.
  5. **Knocking:** everyone else gets one last turn, then hands are shown. One knock per round.
  6. **End of a round:** the lowest score pays a chip into the pot. With no chips left you're on **Grace**; lose again and you're out.
  7. **Scit Scat:** 31 in one suit. Everyone else pays a chip at once.
  8. **Using the app:**
     - Sign in with Google.
     - Only hosts (admins) can create a table. The host tells everyone its name, and you join by typing it.
     - The host starts the game. Seats are shuffled.
     - The dealer taps Deal, or the game deals for them after 30 seconds.
     - Tap a pile to take a card; tap a card in your hand and then "Throw away" to discard; or tap Knock.
     - Chat (once W3 ships).
     - The Menu has Resign, Leave and, for the host, Cancel and Remove.
     - If your connection drops, just reopen the page: you'll be back in your seat.
  9. **FAQ (the fine print):**
     - What if the face-down pile runs out?
     - What happens with ties for the lowest score?
     - Scit Scat straight from the deal, or after a knock.
     - What if everyone was dealt 31?
     - What if everyone left is on Grace and they all tie?
     - What happens to someone's cards and chips when they resign or are removed?
     - What if a player disconnects on their turn?
     - Why can't I create a table?
     - "That table name is taken" or "already started".
- **Written for people, not lawyers:** short sentences, the common case first. Every rule is checked against the game engine and the decisions in plan §6, so the page matches what the app actually does. You review the wording before it ships.
- **A "How to play" link on every screen,** opening the page in a new tab (`target="_blank"`). That's the sign-in page (next to Privacy · Terms), Home, the lobby, the game, the game-over screen, Manage users, and the privacy and terms pages. In the game it's a small link in the top bar beside Menu, so it never takes table space (Q4).
- **The logo in the top bar** (Q4): a compact "Scit Scat ♠♥♦♣" wordmark at the top of the lobby and game screens, small enough that the bar doesn't get taller, as a reminder of what you're playing. It shares one component with the start page's big title, so they always match.

**Tests:** a browser test visits each screen, checks the link is there and opens a new tab, and that the page loads with no security-policy violations.

## W3: Table chat

**Goal:** a simple chat to everyone at your table. Type below your hand; messages appear in the table's activity box (the one that says what's happened), mixed in with the moves.

**How it works:**

- **Sending:** a one-line box with a Send button, right below your hand. Enter sends. Messages are up to 200 characters. The box empties when the message is sent; if it can't be sent, you get it back with the reason. While you're offline you can type but not send.
- **Showing:** chat appears in the activity box, newest first like everything else, styled so it stands apart from moves: **Ann:** "nice knock". Your own show as **You**. The box stays where it is, directly below the chat input, so new messages appear right where you're looking.
- **Who can chat:** everyone at the table, including players who are out or resigned and are watching. People who leave or are removed stop receiving messages.
- **Where:** in the lobby while waiting for the host (Q2), during the game, and on the game-over screen ("good game!").

**Server and protocol:**

- **Sending:** a new request, `chat:send { text }`. It's validated with Zod: trimmed, 1–200 characters, no control characters, and limited to people at a table.
- **Receiving:** a new event, `chat:message { id, fromId, name, text, at }`, sent to every member of that table only.
- **Rate limit:** a per-user chat limit, separate from moves (about 5 messages per 10 seconds), so a flood can't drown out the table.
- **Stored with the table** (Q3): a new `chat_messages` table in Postgres (table, sender, text, time), added with a migration. A message is saved before it's sent to anyone, the same "save, then tell everyone" order as game moves, so a message people have seen survives a restart.
- **History:** when you join, refresh or reconnect, you're sent the table's last 50 messages. A restarted server loads them along with the games in progress.
- **Privacy:** chat text is stored in the database with its table, but **never written to the logs**, the same rule as cards. A test proves it, even when a save fails: database errors used to carry the values being saved (chat, or cards) into the logs, so now only the reason is logged. The privacy policy's list of what we collect gains a "Chat messages" item: shown to the people at your table, stored with that table, and deleted with your account on request. The terms already ask people to be kind.
- **How long it's kept:** a cleanup deletes chat **30 days after its table finishes or is cancelled** (an hourly job, like expired sessions), so the privacy policy can state a simple limit. The game records themselves stay.
- **Safety:** React shows messages as plain text, so they can't inject anything into the page. No link previews and no automatic links. Hosts can already remove someone who misbehaves.

**Tests:**

- **Server:**
  - messages reach everyone at the table and nobody at other tables;
  - spectators can chat;
  - removed players stop receiving;
  - validation and the rate limit;
  - history on reconnect, and after a server restart;
  - the 30-day cleanup;
  - nothing in the logs.
- **Web:** the chat box (send, clear, disabled offline, too-long input) and chat entries in the activity box.
- **Browser:** two players chat in the lobby and during a game, on both phone sizes, and the conversation is still there after a refresh.

## W4: Scit Scat on the draw

Added after W2 shipped, from goal 4, and **released before W3** because it's small and separate from chat.

**Goal:** taking a card that makes 31 is a Scit Scat at once, as at a real table. You no longer have to throw the extra card away first.

- **Either pile, any turn,** including the last lap after a knock. The engine throws away the extra card itself, then ends the round exactly as before.
- **If there's a choice** (an Ace and three ten-point cards of one suit), the lowest goes, in the order 10, J, Q, K.
- **Nothing new for the app to show:** the activity box lists the take, the discard and the Scit Scat, and the full-screen announcement appears as it does now.
- Recorded as decision 26 in [plan.md](plan.md), and in [rules.md](rules.md) and the Instructions page.

## Checklist

### W1: Tap a pile to take its card

- [x] Pile cards become buttons on your turn, with the same accessible names as the old Take buttons
- [x] Shared "selectable" style (yellow border and glow, still when reduced motion is on), also used for choosing a discard
- [x] "Select a card or knock" / "Select a card" prompt in the table area; hand prompt no longer repeats it
- [x] Take buttons removed; table area shorter on phones
- [x] Component tests; browser tests updated; screenshots reviewed at 412px and 360px
- [x] Released and deployed (v1.1.0)

### W2: Instructions page

- [x] `instructions.html` written from rules.md, the decisions and the app's flows, and checked against the engine
- [x] Your review of the wording
- [x] "How to play" link (new tab) on every screen and on the privacy and terms pages
- [x] Compact Scit Scat logo in the lobby and game top bars, sharing one component with the start page's title
- [x] Browser test: link on each screen, opens in a new tab, no CSP violations
- [x] Released and deployed (v1.2.0)

### W3: Table chat

- [x] Protocol: `chat:send`, `chat:message`, and history on join or reconnect
- [x] Database: `chat_messages` table (migration); chat saved before it's broadcast, and restored with tables on restart
- [x] Server: validation, membership, per-user chat rate limit, history (last 50) on join or reconnect, never logged
- [x] 30-day cleanup of chat after its table ends
- [x] Web: chat box below your hand, and in the lobby and game-over screens; chat entries in the activity box
- [x] Privacy policy: "Chat messages" in what we collect, and how long they're kept
- [x] Server, web and browser tests, including the log audit
- [x] Instructions page gains the chat line
- [x] Released and deployed (v1.4.0)

### W4: Scit Scat on the draw (released before W3)

- [x] Engine: a draw that makes 31 throws away the extra card and declares Scit Scat
- [x] Tests: both piles, after a knock, the lowest of three tens, and draws that don't make 31
- [x] rules.md, decision 26, and the Instructions page
- [x] Released and deployed (v1.3.1)

## Decisions

| #   | Question                                                            | Answer                                                                                                                                                         |
| --- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Should tapping a pile take the card at once, or ask you to confirm? | **At once:** a simple tap-to-take. If people complain, a confirm step can be added later.                                                                      |
| Q2  | Chat in the lobby too, while waiting for the host to start?         | **Yes.**                                                                                                                                                       |
| Q3  | Should chat history survive a refresh?                              | **Yes, and restarts too:** chat is stored in the database with the table, like game events.                                                                    |
| Q4  | In the game, where should "How to play" go?                         | **A small link in the top bar, beside Menu.** Also: a small Scit Scat logo in the top bar of the lobby and game screens, as a reminder of what you're playing. |
| Q5  | How long is chat kept?                                              | **30 days after its table finishes or is cancelled**, then deleted by an hourly cleanup.                                                                       |
