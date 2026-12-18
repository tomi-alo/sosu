# sosu

An iPhone app for two people on different music services (Spotify and Apple Music). It keeps shared playlists ("Mixes") and a shared "play next" queue, and whoever is on aux plays them on their own service.

## Status

Early, still being built.

**Works today**
- The Mix screen on an iPhone (through Expo Go): song list, player, and a queue you can spin, reorder and remove from. Light or dark follows the phone.
- The first database tables (`mixes`, `mix_songs`), locked so the app cannot read them yet.
- Spikes: Spotify login and API calls, reading an Apple Music playlist link, matching songs across the two.

**Not yet**
- No sound: the songs on screen are stand-ins.
- Nothing is saved or shared between the two phones.
- No sign-in, no real playlist import.

## Run it

You need Node and the Expo Go app on an iPhone.

```
cd mobile
npm install
npx expo start      # scan the QR code with the iPhone camera
npm test            # app tests
npx tsc --noEmit    # type check
```

Database tests need Docker running. From the repo root:

```
npx supabase start
npx supabase test db
npx supabase stop
```

## Where things are

| Folder | What is in it |
| --- | --- |
| `mobile/` | The iPhone app (Expo + TypeScript) and its tests |
| `supabase/` | Database changes and database tests |
| `spikes/` | Small experiments that checked risky ideas first |
| `docs/` | [How it works](docs/ARCHITECTURE.md) and [why](docs/DECISIONS.md) |
