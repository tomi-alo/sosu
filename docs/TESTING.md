# Testing in sosu

How we decide which tests to keep, and what we learned from checking them. Started 2027-01-01.

## The basics

A test sets something up, does one thing and checks the result. Tests never run on a phone. They are alarms:
they go off when a later change breaks a promise.

- **Deleting a test never changes the app.** It only changes what we would notice later.
- **Passing proves little by itself.** A test is proven when it fails on broken code and passes on good code.
- **A pretend player is not a phone.** These tests cannot show how a real iPhone, Spotify or Apple Music behaves.

## Is this test worth keeping?

1. Could it really happen to one of us?
2. Would we notice: music stopping, the wrong song, a queued song lost, or a screen that feels wrong?
3. Is it the only test that catches it?

- Three yeses: keep it.
- No to 3: merge or remove it.
- Rare, but it could hurt how sosu works or feels: keep it. Rare and harmless: it can go.

## Checking a group of tests

1. List what the tests promise, in plain words.
2. Copy the app somewhere else. Never break the real one.
3. In the copy, break the code one small way at a time and note which tests fail. First run it with no break: everything must pass.
4. A test that caught nothing may only mean we never broke what it guards. Aim a break at it before judging it.
5. Sort: keep, merge, fix or remove. When two inputs take the same path, keep one of each, paired differently
   (Play with one error, a tapped song with the other).
6. Have someone who did not write the list argue against every removal.
7. Edit, then run the same breaks again. Everything caught before must still be caught.
8. Run all the tests, the type check and lint, then commit that group alone.

The limit: this only covers the breaks we thought of.

## Before adding a test

- Look for a test that already fails for the same break. Extend it instead of copying it.
- Watch the new test fail for the reason in its name.
- Testing two buttons that share their code? Test the shared part once, and each button only where it differs.

## Lessons: the app

### The same check, copied for Play and for a tapped song (wake.test.tsx)
- **Found:** 62 tests. 16 caught nothing that another test in the file did not.
- **Why it happened:** the tests came in three commits on one day. Two of them used loops that ran a check for
  both Play and a tapped song, and the first repeated its Play checks for a tapped song. Probably (a guess)
  nobody compared the new tests with the old ones, because each commit was about its own fix.
- **How we know:** 55 breaks. 48 were caught before, and the same 48 after.
- **Next time:** before looping a test over two inputs, check whether the code treats them differently.

### A test that could not fail for its own reason (wake.test.tsx, the full time bar)
- **Found:** with the full bar's wait broken, all 62 tests still passed, including the one named after it.
- **Why it happened:** the test moved its clock 12 seconds in one jump. The screen is not redrawn inside a jump,
  so the bar never filled. It did fail for a different break, which made it look fine.
- **How we know:** in steps of 100 ms the bar fills, and the test fails on the broken code and passes on the good code.
- **Next time:** if something must happen on screen halfway, move the clock in small steps. Break the exact thing in the test's name.

### A removal that looked safe and was not (wake.test.tsx, telling the server it is a retry)
- **Found:** we planned to remove 17. A reviewer with fresh eyes showed that one was the only alarm for Play's retry message.
- **Why it happened:** our break hit Play and the tapped song together, so the two tests looked the same. Play sends
  nothing extra, and a tapped song sends its song, so the code can break for one and not the other.
- **How we know:** with only Play's message broken, the other 45 tests pass and this one fails. It stayed.
- **Next time:** if two inputs carry different data, break them one at a time.

### Breaks that nothing in wake.test.tsx noticed
Seven of the 55. Not judged yet: some may be harmless because another check backs them up. Look at them before adding any test.
They are: a wake-up kept for the next return, an old wake-up kept after a newer tap (two places), a changed session or a
changed song not checked by itself, the tapped song shown before it is sure, and the button's wait not being renewed.

### Results that could not be trusted (her phone playing, first try)
- **Found:** the run with no break crashed, and 35 of 61 runs gave no result.
- **Why it happened:** the computer ran out of memory with five runs going at once. The disk was nearly full too, which probably made it worse.
- **How we know:** the crash reports say "out of memory", and there was no clean run to compare with.
- **Next time:** check for free space first, wait for the run with no break to pass before starting the rest, and run two at a time to begin with.

### Three tests that passed with their own promise broken (host.test.tsx, playbackfixes.test.tsx)
- **Found:** "a song from another Mix", "a big import" and "Previous twice" all passed when we broke exactly what they are named after.
- **Why it happened:**
  - Another Mix: the test moved the Mix too early, so her phone's ordinary look had already loaded it before the tap arrived.
  - A big import: it worked when written. The same day, a look for changes every 10 seconds was added, and that found the songs too.
  - Previous twice: it checked the queue and the next songs, never which song was playing.
- **How we know:** each fixed test fails on the broken code and passes on the good code. Four breaks nothing noticed are now caught.
- **Next time:** check the thing in the test's name, at the moment it is risky. When a new safety net is added, break the old one again:
  its test may now be passing because of the new one.

### Removals that looked safe and were not (host.test.tsx, playbackfixes.test.tsx)
- **Found:** we planned to remove 19. A reviewer with fresh eyes objected to 3. We tested 2 of them, and each was the only alarm for
  something: a queued repeat kept when another song is queued later, and paused music left paused when sosu is reopened. Both stayed.
  For the third, the check moved into its near-copy in `drive.test.tsx`.
- **Why it happened:** our break dropped the repeat whenever any song was queued. Tests that queue both songs at once failed too, so it looked covered.
- **How we know:** with the repeat dropped only for a song queued later, one test fails out of the 185 we ran.
- **Next time:** before removing a test, write the break that only its own story would meet.

### Broad breaks say little (her phone playing)
- **Found:** three breaks failed 39 to 100 tests each, because the shared setup of `queueturns` checks the queue before the test begins.
- **Next time:** do not count such a break as proof that a test is needed or covered. Aim a narrow one.

### More runs at once was not faster
- **Found:** four runs at once took about 2 minutes each, and two at once about 50 seconds each. Running on battery probably slowed it too.
- **Next time:** plug the laptop in, run two at a time, and give a run that timed out another go on its own before believing it.

### Breaks that nothing noticed (her phone playing)
Seventeen of the 101. Not judged yet. At least two have a second safety net (her phone going quiet when he takes over, and asking for
permission), and one hit a path the app does not use (opening a new Mix). The names are the switches in the break scripts:
skipped_99, played_lined_up_again, jump_marks_nothing, jump_forgets_left, zero_steps_believed, back_keeps_heard, tap_counts_as_round,
repeat_by_clock_missed, one_try_after_end, takeover_keeps_playing, left_not_after_previous, new_list_unseen, c_asked_song_falls_back,
c_repeat_window_short, c_start_not_a_move, c_permission_only_takeover, c_new_mix_not_opened.

### Six more tests that passed with their own promise broken (sessions and song changes)
- **Found:** join, sessionfixes, reopen, skip and progress each had at least one. Three ways it happened:
  - Two things changed at once. "End the session?" had to close when the session was replaced, but the test also changed who was on aux, which closes it anyway.
  - "Before" was noted too late. The test compared the session with a copy made after three seconds of reports, when it could already be wrong.
  - It never looked at the moment of risk: only the final song, a line that was hardly along, or a screen it did not check.
- **How we know:** each fixed test fails on the broken code and passes on the good code.
- **Next time:** change one thing at a time, note "before" before anything starts, and check at the risky moment as well as at the end.

### Two values that look the same hide a break (poll.test.tsx, shuffle)
- **Found:** a reviewer with fresh eyes saved the test for shuffle stuck on your own tap. In every other test your tap and the server say the same.
- **How we know:** with the reset moved to the end of a session, only that test fails.
- **Next time:** make the phone and the server disagree, or the test cannot tell which one is on screen.

### A timeout can fail its neighbours (sessions and song changes)
- **Found:** with six runs at once, one slow test ran out of time and ten others failed with it, so a break looked caught. Alone, all 118 passed.
- **Next time:** look for timeouts before counting a break as caught, and run those on their own. Six at once did work on mains power with 20 cores.

### Breaks that nothing noticed (sessions and song changes)
Thirty of the 225. Not judged yet. Some have a second safety net, and some may be caught by tests outside this group, which we did not run:
asks_every_look, d_full_timer_not_cleared, each_visit_looks_again, ended_still_shows, end_leaves_hers_playing, end_looks_not_stopped,
end_looks_not_waited, her_asked_about_his, his_asked_about_hers, keep_stays_paused, leaving_survives_tap, live_bar_reused,
looks_with_no_session, look_during_start, look_never_times_out, one_round_ever, own_phone_waits, place_of_gone_song, player_stays_open,
previous_not_looked, queue_change_waits, restart_not_seen, second_look_always, seek_no_new_round, slid_in_kept, takeover_puts_you_out,
tap_never_agrees, tap_while_starting, way_sticks, woken_start_forgets_song.

### Waiting for build 14
Both halves of `queueturns` were left as they were. The pretend players in `host`, `hostfixes` and `playbackfixes` never say their place,
so those tests use the clock code too. When the clock code goes, check which of them still protect something.

## Lessons: the server

Not checked yet. Same steps. Docker must be on, and server tests never run beside the app tests.

## Numbers

| Group | Tests before | After | Breaks caught before | After |
|---|---|---|---|---|
| A. Coming back from Spotify (`wake`) | 62 | 46 | 48 of 55 | the same 48, plus 1 new |
| B. Her phone playing (`queueturns`, `host`, `hostfixes`, `playbackfixes`, `tracedbugs`) | 155 | 137 | 80 of 101 | the same 80, plus 4 new |
| C. Sessions and song changes (`drive`, `quickchecks`, `join`, `reopen`, `songends`, `stillon`, `sessionfixes`, `skip`, `seek`, `poll`, `progress`, `shuffledefault`) | 159 | 118 | 188 of 225 | the same 188, plus 7 new |
