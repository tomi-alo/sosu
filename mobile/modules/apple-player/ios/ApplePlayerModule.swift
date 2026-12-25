import ExpoModulesCore
import MusicKit

// Apple has no remote control for Apple Music, so this phone plays it itself.
// sosu names songs by their Spotify track ID; this turns those into Apple Music songs and back.
struct Wanted: Record {
  @Field var trackId: String = ""
  @Field var isrc: String?
  @Field var title: String = ""
  @Field var artist: String = ""
}

public class ApplePlayerModule: Module {
  private var found: [String: Song] = [:]        // trackId -> Apple song
  private var names: [MusicItemID: String] = [:] // Apple song ID -> trackId

  public func definition() -> ModuleDefinition {
    Name("ApplePlayer")

    // Asks for permission the first time. False = no permission, or no Apple Music subscription.
    AsyncFunction("authorize") { () async throws -> Bool in
      guard await MusicAuthorization.request() == .authorized else { return false }
      return try await MusicSubscription.current.canPlayCatalogContent
    }

    // Replaces everything and starts at the first song. Returns the trackIds Apple Music does not have.
    AsyncFunction("start") { (wanted: [Wanted], positionMs: Int) async throws -> [String] in
      let songs = try await self.resolve(wanted)
      let player = ApplicationMusicPlayer.shared
      guard !songs.isEmpty else { return wanted.map { $0.trackId } }
      player.queue = ApplicationMusicPlayer.Queue(for: songs)
      try await player.prepareToPlay()
      player.playbackTime = TimeInterval(positionMs) / 1000
      try await player.play()
      return wanted.map { $0.trackId }.filter { self.found[$0] == nil }
    }

    // Changes what comes after the current song without interrupting it.
    AsyncFunction("setUpcoming") { (wanted: [Wanted]) async throws in
      let songs = try await self.resolve(wanted)
      let queue = ApplicationMusicPlayer.shared.queue
      guard let current = queue.currentEntry,
            let at = queue.entries.firstIndex(where: { $0.id == current.id }) else { return }
      let after = queue.entries.index(after: at)
      queue.entries.removeSubrange(after..<queue.entries.endIndex)
      queue.entries.append(contentsOf: songs.map { ApplicationMusicPlayer.Queue.Entry($0) })
    }

    AsyncFunction("play") { () async throws in try await ApplicationMusicPlayer.shared.play() }
    AsyncFunction("pause") { () in ApplicationMusicPlayer.shared.pause() }
    AsyncFunction("next") { () async throws in try await ApplicationMusicPlayer.shared.skipToNextEntry() }

    // Like most players: well into a song, "previous" starts it again.
    AsyncFunction("previous") { () async throws in
      let player = ApplicationMusicPlayer.shared
      if player.playbackTime > 3 { player.restartCurrentEntry() } else { try await player.skipToPreviousEntry() }
    }

    AsyncFunction("state") { () -> [String: Any?] in
      let player = ApplicationMusicPlayer.shared
      var trackId: String?
      if case .song(let song) = player.queue.currentEntry?.item { trackId = self.names[song.id] }
      return [
        "trackId": trackId,
        "playing": player.state.playbackStatus == .playing,
        "progressMs": Int(player.playbackTime * 1000),
      ]
    }
  }

  // By ISRC (the same recording), falling back to a search by name. Keeps the order asked for.
  private func resolve(_ wanted: [Wanted]) async throws -> [Song] {
    let missing = wanted.filter { found[$0.trackId] == nil }
    let codes = missing.compactMap { $0.isrc }
    for start in stride(from: 0, to: codes.count, by: 25) {
      let batch = Array(codes[start..<min(start + 25, codes.count)])
      let reply = try await MusicCatalogResourceRequest<Song>(matching: \.isrc, memberOf: batch).response()
      for song in reply.items {
        for one in missing where one.isrc != nil && one.isrc == song.isrc { remember(one.trackId, song) }
      }
    }
    for one in missing where found[one.trackId] == nil {
      var request = MusicCatalogSearchRequest(term: "\(one.artist) \(one.title)", types: [Song.self])
      request.limit = 1
      if let song = try await request.response().songs.first,
         song.title.lowercased().hasPrefix(one.title.lowercased().prefix(8)) {
        remember(one.trackId, song)
      }
    }
    return wanted.compactMap { found[$0.trackId] }
  }

  private func remember(_ trackId: String, _ song: Song) {
    found[trackId] = song
    names[song.id] = trackId
  }
}
