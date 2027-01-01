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

struct PlayerState: Record {
  @Field var trackId: String?
  @Field var playing: Bool = false
  @Field var progressMs: Int = 0
  // Where the player is in its own list, so sosu can count what passed while it slept. Nil: it cannot be found
  @Field var place: Int?
  @Field var count: Int = 0
}

struct Lined: Record {
  @Field var place: Int?
  @Field var count: Int = 0
  @Field var missing: [String] = []
}

public class ApplePlayerModule: Module {
  private let catalog = Catalog()

  public func definition() -> ModuleDefinition {
    Name("ApplePlayer")

    // Asks for permission the first time. False = no permission, or no Apple Music subscription.
    AsyncFunction("authorize") { () async throws -> Bool in
      guard await MusicAuthorization.request() == .authorized else { return false }
      return try await MusicSubscription.current.canPlayCatalogContent
    }

    // Replaces everything and starts at the first song. Returns the trackIds Apple Music does not have.
    AsyncFunction("start") { (wanted: [Wanted], positionMs: Int) async throws -> [String] in
      let (songs, missing) = try await self.catalog.resolve(wanted)
      guard let first = songs.first else { return missing }
      let player = ApplicationMusicPlayer.shared
      player.queue = ApplicationMusicPlayer.Queue(for: songs, startingAt: first)
      try await player.prepareToPlay()
      player.playbackTime = TimeInterval(positionMs) / 1000
      try await player.play()
      return missing
    }

    // Changes what comes after the current song without interrupting it. Returns where that song is in the list.
    AsyncFunction("setUpcoming") { (wanted: [Wanted]) async throws -> Lined in
      let (songs, missing) = try await self.catalog.resolve(wanted)
      let queue = ApplicationMusicPlayer.shared.queue
      let lined = Lined()
      lined.missing = missing
      guard let current = queue.currentEntry,
            let at = queue.entries.firstIndex(where: { $0.id == current.id }) else { return lined }
      let after = queue.entries.index(after: at)
      queue.entries.removeSubrange(after..<queue.entries.endIndex)
      queue.entries.append(contentsOf: songs.map { ApplicationMusicPlayer.Queue.Entry($0, startTime: nil, endTime: nil) })
      lined.place = queue.entries.distance(from: queue.entries.startIndex, to: at)
      lined.count = queue.entries.count
      return lined
    }

    AsyncFunction("play") { () async throws in try await ApplicationMusicPlayer.shared.play() }
    AsyncFunction("pause") { () in ApplicationMusicPlayer.shared.pause() }
    AsyncFunction("next") { () async throws in try await ApplicationMusicPlayer.shared.skipToNextEntry() }

    // Like most players: well into a song, "previous" starts it again.
    AsyncFunction("previous") { () async throws in
      let player = ApplicationMusicPlayer.shared
      if player.playbackTime > 3 { player.restartCurrentEntry() } else { try await player.skipToPreviousEntry() }
    }

    AsyncFunction("state") { () async -> PlayerState in
      let player = ApplicationMusicPlayer.shared
      let state = PlayerState()
      let entries = player.queue.entries
      let current = player.queue.currentEntry
      state.count = entries.count
      if let current, let at = entries.firstIndex(where: { $0.id == current.id }) {
        state.place = entries.distance(from: entries.startIndex, to: at)
      }
      if case .song(let song)? = current?.item {
        state.trackId = await self.catalog.name(of: song.id)
      }
      state.playing = player.state.playbackStatus == .playing
      let time = player.playbackTime
      state.progressMs = time.isFinite ? Int(time * 1000) : 0
      return state
    }
  }
}

// What has been looked up. An actor, because calls from the app can overlap.
private actor Catalog {
  private var found: [String: Song] = [:]        // trackId -> Apple song
  private var names: [MusicItemID: String] = [:] // Apple song ID -> trackId

  func name(of id: MusicItemID) -> String? { names[id] }

  // By ISRC (the same recording), falling back to a search by name. Keeps the order asked for.
  func resolve(_ wanted: [Wanted]) async throws -> (songs: [Song], missing: [String]) {
    let unknown = wanted.filter { found[$0.trackId] == nil }
    let codes = unknown.compactMap { $0.isrc }
    for start in stride(from: 0, to: codes.count, by: 25) {
      let batch = Array(codes[start..<min(start + 25, codes.count)])
      let reply = try await MusicCatalogResourceRequest<Song>(matching: \.isrc, memberOf: batch).response()
      for song in reply.items {
        for one in unknown where one.isrc != nil && one.isrc == song.isrc { remember(one.trackId, song) }
      }
    }
    for one in unknown where found[one.trackId] == nil {
      var request = MusicCatalogSearchRequest(term: "\(one.artist) \(one.title)", types: [Song.self])
      request.limit = 1
      if let song = try await request.response().songs.first,
         song.title.lowercased().hasPrefix(one.title.lowercased().prefix(8)) {
        remember(one.trackId, song)
      }
    }
    return (wanted.compactMap { found[$0.trackId] }, wanted.map { $0.trackId }.filter { found[$0] == nil })
  }

  private func remember(_ trackId: String, _ song: Song) {
    found[trackId] = song
    names[song.id] = trackId
  }
}
