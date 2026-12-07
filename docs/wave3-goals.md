# Wave 3 - Single player mode

Multi player mode is working well. I would like to add a single plyer mode where you play against
automated opponents. This would add an option to the start screen where instead of joining a
table, you start single player model (no need for a table name in this case, the table could
just be called "<user name> // single player". And a dropdown would allow you to pick the
number of automated opponents from 1-4.

For the human player, gameplay looks identical to multi-player mode, but the other players
would be bots.

The bots should implement a reasonable strategy that incorporates the following elements:

- The bot _must not_ cheat. The bot cannot make use of knowledge of the unplayed cards,
  and should play on equal information footing as a human player.
- The higher the bot's score, and the earlier the round, the more likely the bot is to knock
- The bot will make a balanced choice between the discard card and the unplayed card,
  looking at which one is likely to give higher expected value.
- If the bot sees other players taking high cards, the bot will be more conservative about
  knocking, under the assumption that the other players now have hard scores to beat.
- On the other hand, if the bot sees other players taking aces, especially aces where
  there have not been visible discards of the ten-valued cards in that suit, then the
  bot should assume that the player with the ace is trying to build to Scit Scat, and
  slightly increase its willingness to take a risk and knock.
- If the bot itself has an ace, and moreso if the bot also has a ten in the same suit,
  the bot can become more patient about knocking, in the hopes of scoring a scit scat.
  This patience is adjusted based on how many ten cards in the same suit have been
  discarded. If some have gone by, the bot is less willing to hunt for Scit Scat.
- Bots should have a random value assigned at the beginning of the game that adjusts
  how aggressive / risk seeking the bot is. More aggressive bots will knock faster,
  while less aggressive bots will be patient about building up a higher score. Having
  bots with these different behavior settings will make gameplay more interesting
  and varriea.
