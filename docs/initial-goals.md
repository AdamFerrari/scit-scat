# Scit Scat web card game

## Basic goals

- Our goal is to create a web version of the card game "Scit Scat" according to the rules found in docs/rules.md
- Scit Scat is a multi player game, and we would like to be able to support games with up to 8 players. The game should support the creation of a named "table", players joining a table, and then the table creator can initiate play on the table, and play continues until someone wins or the table creator cancels the game.

## Technical goals

- The game should use a web/html UI and be playable on a mobile device or computer.
- The game requires a backend service to manage the set of tables that have been created, manage the player and game state at each table, and to perform scoring and gameplay logic. I'd like to use Node / Typescript for the backend.
- Database should be Postgres
- Front end should use React
- I'd like to actually deploy this game on the public web, so the app needs to be secure, and we will need to have a secure deployment plan once the game is ready to go to prod.
- Also, the game should support authentication. Let's keep it simple and require Google for auth.

## Game initiation UX

- Let's start really simple. There are three types of users: players, admins, and me (adam.ferrari@gmail.com)..
- For now, make a simple management page accible only by me (adam.ferrari@gmail.com) that allows me to see the user list and upgrade users to admin.
- Players may only join an existing table. They log in, and must type in the name of a table to join. The admin will tell them that name offline.
- Admins can also join a table, but they have the added ability to create a new table. They need only give the new table a name, and then it exists.
- Admins can also see the list of tables they are mananging, who has joined each table, and they can start play on the table.
- Once play is started on a table, players can no longer join.
- Players may resign play at any time, at which point their chips go in the pot, their cards go to the bottom of the discrard pile, and they are removed from play.
- The admin can also kick players out of a game at any point, at which point their chips go intp the pot, their cards go under the disczard pile, and play continues.

# Game play UX

- You can always see your hand and the top card on the discard pile
- When it is your turn, you are given the choice of "take top of discard", "take top of unplayed", or "knock"
- If you take a card, you are then given the option of which of your 4 held cards to discard.
- When another player goes, you can see what choice they make: "top discard", "top unplayed", or "knock" and you see the card that they add the discard if any.
- If someone has knocked, you see it clearly on the screen.
- If a player gets Scit Scat, all players are notified and the round ends.
- At the end of the round you see each players hand and score in order, and the losers are announced.
- Then the dealer initiates a new round, and a fresh deal is performed.
