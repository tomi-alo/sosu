# sosu
iPhone app for two people: shared Mixes and a queue, played by whoever is on aux.
Why things are the way they are: docs/DECISIONS.md. Backend: docs/BACKEND.md.

## Commands
- In mobile/: `npm test`, `npx tsc --noEmit`, `npx expo lint`
- Server and database tests (Docker on): see README. `db reset` is local only: never `--linked` or `--remote`.

## How sosu feels
- Anything you scroll past uses `Still`. Single buttons use `Springy`. (Motion.tsx)
- New list? Add it to `scrolledlists.test.tsx`.
- Sizes come from sizes.ts, colours from colors.ts. Orange = Spotify person, blue = Apple Music person.
- No picture: show the music note (`NoArt`).
- Ask before anything that removes songs or imports a whole playlist.
- Error notices clear themselves after 3 seconds.

## Before building or fixing UI
- Find the closest existing screen and match it.
- Fixing a feel problem? Search for every similar place and list them first.

## Never
- Send a Spotify token to a phone.
- Resend a "play" whose reply was lost.
