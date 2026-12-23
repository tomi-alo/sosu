# sosu

An iPhone app for two people on different music services (Spotify and Apple Music). It keeps shared playlists ("Mixes") and a shared "play next" queue, and whoever is on aux plays them on their own service.

## Status

In development. The songs on screen are stand-ins, and there is no sound yet.

**Works today**
- The Car Mix screen on an iPhone (through Expo Go or TestFlight): song list, Play and Shuffle, a description, the player with a progress line, and a queue you can spin, reorder and remove from, and an "I’m on aux" button that asks before ending a session. Swipe up from the player for the queue, down to close it.
- A sidebar with your photo, names and light, dark or automatic theme.
- Sign-in with email and password, once the app is pointed at your own Supabase project.
- The server side, tested on a local Supabase against stand-ins for Spotify and Apple Music: importing playlists, search, the shared queue and playback control.
- Spikes: Spotify login and API calls, reading an Apple Music playlist link, matching songs across the two.

## Run it

You need Node and the Expo Go app on an iPhone.

```
cd mobile
npm install
npx expo start      # scan the QR code with the iPhone camera
npm test            # app tests
npx tsc --noEmit    # type check
```

To install it on an iPhone without your computer, build with EAS and TestFlight (needs your own Expo and Apple Developer accounts):

```
cd mobile
npx eas-cli@latest build --platform ios --profile production --auto-submit
```

To turn on sign-in, copy `mobile/env.example` to `mobile/.env` and fill in your project's publishable key. [Backend guide](docs/BACKEND.md) covers setting up the project and accounts.

Database and server tests need Docker running. From the repo root:

```
npx supabase start
npx supabase db reset
npx supabase test db
node supabase/tests/run-functions.ts
npx supabase stop
```

## Where things are

| Folder | What is in it |
| --- | --- |
| `mobile/` | The iPhone app (Expo + TypeScript) and its tests |
| `supabase/` | Database changes, server functions and their tests |
| `spikes/` | Small experiments that checked risky ideas first |
| `docs/` | [How it works](docs/ARCHITECTURE.md), [the backend](docs/BACKEND.md) and [why](docs/DECISIONS.md) |
