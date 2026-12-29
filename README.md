# sosu

An iPhone app for two people on different music services (Spotify and Apple Music). It keeps shared playlists ("Mixes") and a shared "play next" queue, and whoever is on aux plays them on their own service.

## Status

In development, and on TestFlight for the two of us. Playing from the Apple Music phone has not been tried on a real iPhone yet.

**Built**
- Mixes with your real songs: tap one to play it, start a session with "I'm on aux", pause, skip, previous, shuffle, and a queue you can spin, reorder and remove from.
- Either phone can start a session, join the other's or take over. The Apple Music phone plays the music itself (MusicKit).
- More than one Mix, with song counts and "Add to another Mix". Each Mix has a description and photo shared by both phones.
- Swipe right to queue, swipe left to remove, or Select to remove many at once. Removing a song also removes it from the Spotify copy.
- Importing Spotify playlists, Apple Music playlists picked on the iPhone, or a playlist link, with a history of what each import added and could not match.
- Searching to add a song or play it next, searching within a Mix, and dragging the time bar to jump.
- A sidebar with Connect Spotify, your photo, names and light, dark or automatic theme.
- Sign-in with email and password.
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

For your own copy, put your app's App Store Connect ID in `mobile/eas.json`.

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
