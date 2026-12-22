# Brandon Family Jeopardy (Clue Board)

A Jeopardy-style game for game night. The board runs on a TV or laptop. Everyone plays from their own phone: buzzing in, picking clues, and answering by voice or by typing.

- **Host screen:** `https://brandonmakes90.github.io/BrandonFamilyJepordy/`
- **Phones:** scan the QR code on the TV, or open `…/play.html` and enter the room code.

## How a game works

1. Open the host screen on the TV or laptop. It shows a QR code and a 4-letter room code.
2. Players scan the code, type their name, and tap **Join**. Allow the microphone when asked.
3. On the TV, pick the game length, difficulty (Easy, Medium or Hard) and whether to include 18+ categories, then click **Start game**. Swap any categories you don't like, then click **Start round**.
4. The player in control picks a clue on their phone, either by tapping it or by saying something like "Hockey for 400".
5. After the clue is read, everyone races to hit **BUZZ**. The winner says their answer right away, and the game judges it automatically.
6. If the auto-judge gets one wrong, click **Overrule** on the TV within a few seconds.
7. Daily Doubles and the final round wagers are entered on the phone.

Voice answers work in Chrome on Android and in Safari on iPhone (Siri / dictation must be on). Any phone can type answers instead.

## Phone tools (Clue Board)

Under the game on every phone there are three buttons:

- **TV controls:** run the TV from any phone, with buttons like Start game, Start round, Skip reading, Nobody knows, Back to board, Overrule, and the final-round steps. Handy when the TV only has a remote.
- **Test microphone:** step 1 checks the page can use the mic, with a live level bar. Step 2 checks voice-to-text, and it explains what to fix if something fails. It's also on the join screen.
- **Narrator:** if the TV browser can't talk, which is the case on Samsung TVs, set **Read clues aloud → On a phone** in the TV lobby. Then turn Narrator on for one phone, ideally one connected to a speaker. That phone reads every clue, and the buzzers open when it finishes. Keep that phone's screen on.

## Who Said It?

A second party game lives at `/who/` (jep.brandonwait.com/who). Everyone answers the same prompt anonymously on their phone, then the TV shows each answer and everyone votes on who wrote it.

- **Scoring:** +100 for each correct guess, +100 to the author for every person they fool, and +50 per vote for the funniest answer at the end of each round.
- **Spice:** Mild only, Mixed (starts mild and gets spicier) or Mostly spicy. There are about 90 mild and 70 spicy prompts.
- **Your own prompts:** type them into the lobby box, one per line. They're mixed into the game first.
- Needs at least 3 players. Recently used prompts are skipped. Use **Skip ahead** (or the right arrow key) on the TV to move things along.
- Files: `who/index.html`, `who/host.js`, `who/play.html`, `who/prompts.js`.

## Mind Meld

A Wavelength-style guessing game at `/meld/` (jep.brandonwait.com/meld). Each turn has a spectrum card, like Overrated to Underrated. The psychic's phone shows where a hidden target sits on the dial, and they give a clue that would land there.

- **Two teams** (Team Nice and Team Naughty, at least 2 each): the psychic's teammates drag one shared dial from their phones, and the TV dial moves live. Then the other team calls whether the target is left or right of the dial. Scoring: 4 for a bullseye, 3 or 2 for close, and +1 to the other team for a correct left/right call (no steal on a bullseye). First to 8, 10 or 15 wins.
- **Everyone for themselves** (3+ players): everyone sets their own dial privately. Each player scores by how close they land, and the psychic scores what their best guesser scored.
- **Cards:** 135 spectrums, plus 25 more 18+ ones with the toggle on. Recently used cards are skipped.
- Tap a name in the lobby to move them between teams, or use **Shuffle teams**.
- Files: `meld/index.html`, `meld/host.js`, `meld/play.html`, `meld/cards.js`, `meld/dial.js`.

## Fishbowl

A team word game at `/fish/` (jep.brandonwait.com/fish). Everyone secretly writes 3 to 6 slips on their phone: people, characters, places or things. Then Team Nice and Team Naughty take turns racing the clock. The clue-giver's phone shows one slip at a time, and they tap **Got it** each time their team guesses it.

- **Rounds:** the same slips go back in the bowl each round. 1. Describe it (anything but the words). 2. One word only. 3. Act it out. You can also add a Sounds only round.
- When the bowl empties mid-turn, the round ends and that clue-giver keeps their leftover seconds to start the next round.
- **Lobby options:** slips each, turn length (30 to 90 seconds), skips on or off, and extra slips from the built-in idea list of 180. Each phone also has an **Idea** button for anyone who's stuck.
- The clue-giver can skip, pause and undo a mistaken tap. On the TV, Space pauses and the right arrow moves on.
- At least 2 players per team. **Replay these slips** at the end plays again with the same bowl.
- Files: `fish/index.html`, `fish/host.js`, `fish/play.html`, `fish/ideas.js`.

## Difficulty and repeats

Every category has clues at five levels, from easiest to hardest. **Medium** puts one of each level on the board, from $200 to $1000. **Easy** fills the board with the easier levels and **Hard** with the harder ones; the dollar values stay the same.

The TV remembers about the last 2,500 clues it has shown and avoids repeating them, as well as categories used in recent games. It stores this in the TV browser, so it carries over between games on the same TV.

## Files

| File | What it is |
|---|---|
| `index.html`, `host.js` | The big-screen host |
| `play.html` | The phone controller |
| `questions.js`, `questions-more.js`, `questions-xmas.js` | The question library: 152 categories (9 of them 18+), 3,260 clues, 60 final clues. New in the Christmas pack: Gun Knowledge, Everything Costco, Country Music, Do You Even Ride? |
| `style.css` | Shared look |
| `firebase-config.js` | Your Firebase connection settings |
| `database.rules.json` | The database rules to paste into Firebase |

## One-time Firebase setup

1. In the [Firebase console](https://console.firebase.google.com/), open the project and go to **Build → Realtime Database → Create Database**. Choose a location and start in **locked mode**.
2. On the database's **Rules** tab, paste the contents of `database.rules.json` and click **Publish**.
3. Go to **Project settings** (gear icon) → **Your apps** → the **</>** (Web) button. Register an app (no hosting needed) and copy the `firebaseConfig` object.
4. Choose **Config**, copy the snippet (it starts with `const firebaseConfig = {`), paste it on the blank line in `firebase-config.js`, and commit.

The Firebase config isn't a secret; access is controlled by the rules. The rules only open the `rooms` area that the game uses.

## Adding questions

Edit `questions.js` or `questions-more.js`. Each category is `["Name", [[clue, answer, [other accepted answers]], …]]`, written in groups of five from easiest ($200) to hardest ($1000). A category can have 5, 10 or 15 clues. The game picks one clue per level at random.
