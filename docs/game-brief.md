# Pounce: the game brief

One page to decide by. The specs in `docs/superpowers/specs` hold the detail.

```text
Promise:      You are a cat at the family table, you play a quick round together, and it feels like game night.
Player:       a couple or family, 2 to 6 people, on one phone, several phones, or phones and the TV;
              ten minutes on the sofa, or a turn whenever they have one
Feelings:     fellowship first, then sensation (chunky, bouncy, loud), then light challenge
Core skill:   the player gets better at reading a hand and knowing when to let a card go,
              and can tell because they lay down sooner
Loop:         draw -> see what the hand could be -> choose what to give up -> discard, about every 20 seconds
Signature:    laying down your whole level, your cat leaping up the tower while everyone watches
Ends when:    someone finishes the top level, and they want another go because it was close
Not doing:    chat, strangers, ads, turn timers, streaks that punish a week away
```

## Loops, by scale (Cat Tower)

| Scale | What repeats | How long |
|---|---|---|
| Turn | draw, decide, discard | about 20 s, plus the others' turns |
| Round | race to lay down the level, then empty the hand | 8 to 11 turns each with two players |
| Game | climb the tower | 3 levels: about 26 turns each. 10 levels: about 102 |
| Week | the Daily Dish, streaks with family | a few minutes a day |

Turns are the middle of 100 simulated games between two House Cats, which play well and never dither.

## Where players stop

The numbers are in the funnel (`docs/funnel.md`), not here: this repo is public. What they say in
words, as of December 2026: people reach Home quickly, but a first game took so long that few got to
the end of one. A win is what makes someone ask for another go, so the first ending came too late.

A host's first table and Practice now play 3 levels. Ten is one tap away in the lobby, and is still
what every later table starts on.

**To check:** whether more first games finish (`game_finished` against `first_move`, for devices minted
after this ships). If they don't, length wasn't the problem: watch five new people play.
