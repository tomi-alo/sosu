# sosu
iPhone app for two people: shared Mixes and a queue, played by whoever is on aux.
Why things are the way they are: docs/DECISIONS.md. Backend: docs/BACKEND.md.

## Commands
- In mobile/: `npm test`, `npx tsc --noEmit`, `npx expo lint`
- Server and database tests (Docker on): see README. `db reset` is local only: never `--linked` or `--remote`.
- Before adding a test, check that no other test already catches the same break. See docs/TESTING.md.

## Touch
- Anything you scroll past uses `Still`: it only fades. Single buttons use `Springy`: they shrink and spring back. (Motion.tsx)
- New list? Add it to `scrolledlists.test.tsx`.
- A tap shows it worked straight away, even if the server is slow.
- Swipes stay under the finger: run them on the animation thread (Reanimated worklets), never through React state.
- A swipe clicks (haptic) at the point where letting go will count. One that did not count goes straight back, with no bounce.
- A sideways swipe must not steal up-and-down scrolling. Copy the offsets in `SwipeToQueue.tsx`.

## Motion
- Use what exists before making a new animation: `Appear` (arrives), `Pop` (comes and goes), `Swap` (list changes), `Loading` (waiting), `SongSwap` (song changes).
- List rows arrive one after another: `<Appear delay={Math.min(place, 8) * 40}>`.
- Things arrive with a slide or a soft spring and leave faster than they came.
- Moving between pages: the whole page moves or fades together. Nothing from the old page flashes through.
- Next leaves to the left, Previous to the right.
- Never guess the next song: show the empty card until it is known.
- Waiting for a list shows its shape (`Loading`), never "empty" or the end of the list.
- Animate only transform and opacity, so it stays smooth.
- Small and calm beats big. No blur: it looked cheap and choppy.
- New motion respects Reduce Motion (`useReduceMotion`): fade or appear instead of moving, only when that setting is on. Never tone an animation down for everyone because of it, and leave the older motion as it is.
- Not done until Tomi has watched it on a real screen.

## Look
- Sizes, corners, gaps and text sizes come from sizes.ts, colours from colors.ts. `sizes.test.ts` fails if a screen steps off them.
- Orange = Spotify person, blue = Apple Music person. Check light and dark: light uses deeper versions.
- Things to tap are at least 44 tall.
- No picture: show the music note (`NoArt`).
- Show Tomi a preview of a visual change before coding it.

## Pop-ups and words
- Never the iPhone's own pop-ups. Use `ask`, `pick`, `askName` and `notice` from Cards.tsx.
- A Modal is its own window: it needs its own `CardHost` and `GestureHandlerRootView`.
- Ask before anything that removes songs or imports a whole playlist. The button says what happens: "Yes, import all", not "OK".
- Error notices clear themselves after 3 seconds and can be swiped up. Bottom pop-ups have no swipe.
- Short, plain words: "Tomi's songs", not "only Tomi's songs". An error says what to do next.

## Before building or fixing UI
- Find the closest existing screen and match it.
- Fixing a feel problem? Search for every similar place and list them first.

## Never
- Send a Spotify token to a phone.
- Resend a "play" whose reply was lost.
