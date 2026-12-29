import ExpoModulesCore
import MediaPlayer

// Reads the playlists in this phone's music library, so their songs can be added to a Mix.
// MediaPlayer, because reading what is on the phone needs permission only, not a subscription.
// "Library" in the names keeps them apart from MusicKit's Playlist and Song in the same pod.
struct LibraryPlaylistRecord: Record {
  @Field var id: String = ""
  @Field var name: String = ""
  @Field var songs: Int = 0
}

struct LibrarySongRecord: Record {
  @Field var title: String = ""
  @Field var artist: String = ""
  @Field var durationMs: Int = 0
}

internal final class LibraryNotAllowedException: Exception, @unchecked Sendable {
  override var reason: String {
    "sosu is not allowed to read your music library"
  }
}

internal final class LibraryPlaylistGoneException: Exception, @unchecked Sendable {
  override var reason: String {
    "That playlist is no longer in your library"
  }
}

// Its own queue: on the shared one, reading a big library would hold up Pause while she is the speaker.
private let libraryQueue = DispatchQueue(label: "sosu.apple-library", qos: .userInitiated)

public class AppleLibraryModule: Module {
  public func definition() -> ModuleDefinition {
    Name("AppleLibrary")

    // Asks for permission the first time.
    AsyncFunction("authorize") { (promise: Promise) in
      MPMediaLibrary.requestAuthorization { status in
        promise.resolve(status == .authorized)
      }
    }

    AsyncFunction("playlists") { () throws -> [LibraryPlaylistRecord] in
      try libraryPlaylists().map { playlist in
        let record = LibraryPlaylistRecord()
        // A string, because a 64-bit number loses digits in JavaScript.
        record.id = String(playlist.persistentID)
        record.name = playlist.name ?? ""
        // Counted the same way songs() lists them, so the two never disagree.
        record.songs = librarySongs(in: playlist).count
        return record
      }
    }.runOnQueue(libraryQueue)

    AsyncFunction("songs") { (playlistId: String) throws -> [LibrarySongRecord] in
      guard let playlist = try libraryPlaylists().first(where: { String($0.persistentID) == playlistId }) else {
        throw LibraryPlaylistGoneException()
      }
      return librarySongs(in: playlist)
    }.runOnQueue(libraryQueue)
  }
}

// Apple offers no public way to tell a playlist folder from a playlist, so folders are listed too.
private func libraryPlaylists() throws -> [MPMediaPlaylist] {
  // Without this, no permission would look like an empty library or a deleted playlist.
  guard MPMediaLibrary.authorizationStatus() == .authorized else {
    throw LibraryNotAllowedException()
  }
  return (MPMediaQuery.playlists().collections ?? []).compactMap { $0 as? MPMediaPlaylist }
}

// A song missing any of these cannot be matched to the same song on Spotify.
private func librarySongs(in playlist: MPMediaPlaylist) -> [LibrarySongRecord] {
  playlist.items.compactMap { item in
    guard let title = item.title, !title.isEmpty,
          let artist = item.artist, !artist.isEmpty,
          item.playbackDuration.isFinite, item.playbackDuration > 0 else { return nil }
    let record = LibrarySongRecord()
    record.title = title
    record.artist = artist
    record.durationMs = Int(item.playbackDuration * 1000)
    return record
  }
}
