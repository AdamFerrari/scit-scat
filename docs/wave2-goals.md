# Wave 2 Goals

Now that we have a working application with solid gameplay, I'd like to plan out and implement the following improvements:

1. I'd like there to be an "Instructions" page. This should be based on a combination of the rules.md, as well as adding instructions about how to use the app, such as the flow for joining a table (the idea that an admin has to create the table, and tell you the name). I'd like the instructions linked from every page in the app, and clicking on the link should open a new browser tab with the Instructions page. A single static html page should be fine for this. Please note that the rules.md is probably overly detailed for a human reader. Ideally this should make the basics of game play super easy to follow, and details such as what happens in exceptional cases can either be skipped or punted down to a detailed FAQ section at the botton.

2. The "Take" buttons for the discard and unplayed piles take up a bunch of vertical real estate and they're not very attractive. I'd like to instead make it that you just click on the card you want to take it, kind of like how you select the discard card. We should make it as clear as possible when you can click the cards - e.g., maybe they get highlighted with an additional yellow border when selectable. And we could place a small message in that center playing box that says "Select a card or knock." That should make the UI a little tidier and more pleasant.

3. I'd like to have a very simple chat feature. The chat input text box could go right below the box with your hand, and chat messages could be shown in the game transcript box at the bottom of the page. This doesn't need features like "send to an individual" - a simple chat to the whole group during the game is fine.

4. As it stands, when you take a card that gives you scit scat, you don't get the scit scat until you discard the extra non-scit scat card. This seems a bit wrong. I'd like to update the rules around scit scat to be: when you pull a card that creates a Scit Scat in your hand, the game automatically discards the extra card not needed for scit scat, and immediately declares scit scat. That is more in line with what happens in real world game play where as soon as you pull the last card needed for scit scat.

-
