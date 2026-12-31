import ExpoModulesCore
import MediaPlayer
import MusicKit
import UIKit

// Reads the playlists in this phone's music library, so their songs can be added to a Mix.
// MediaPlayer, because reading what is on the phone needs permission only, not a subscription.
// "Library" in the names keeps them apart from MusicKit's Playlist and Song in the same pod.
struct LibraryPlaylistRecord: Record {
  @Field var id: String = ""
  @Field var name: String = ""
  @Field var songs: Int = 0
}

struct LibrarySongRecord: Record {
  @Field var id: String = ""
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

// TEMPORARY, for the test build: what each of Apple's two libraries gives for a playlist.
struct CoverRow: Record {
  @Field var id: String = ""
  @Field var name: String = ""
  @Field var sameId: Bool = false
  @Field var sameName: Int = 0
  @Field var sameSongs: Int = 0
  @Field var kitId: String?
  @Field var cover: String?
}

// pictures have their own queue, so they never hold up reading songs
private let coverQueue = DispatchQueue(label: "sosu.apple-covers", qos: .utility)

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

    AsyncFunction("songCovers") { (songIds: [String]) -> [String: String] in
      var covers: [String: String] = [:]
      for id in songIds {
        guard let number = UInt64(id) else { continue }
        let query = MPMediaQuery.songs()
        query.addFilterPredicate(MPMediaPropertyPredicate(value: NSNumber(value: number), forProperty: MPMediaItemPropertyPersistentID))
        if let item = query.items?.first, let file = coverFile(of: item) { covers[id] = file }
      }
      return covers
    }.runOnQueue(coverQueue)

    AsyncFunction("coverCheck") { () async throws -> [CoverRow] in
      guard await MusicAuthorization.request() == .authorized else { throw LibraryNotAllowedException() }
      return try await checkCovers()
    }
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
    record.id = String(item.persistentID)
    record.title = title
    record.artist = artist
    record.durationMs = Int(item.playbackDuration * 1000)
    return record
  }
}

// A small picture file in the cache, which the app can show like any other. nil when the song has none.
private func coverFile(of item: MPMediaItem) -> String? {
  let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("covers")
  let file = folder.appendingPathComponent("\(item.persistentID).jpg")
  if FileManager.default.fileExists(atPath: file.path) { return file.absoluteString }
  guard let image = item.artwork?.image(at: CGSize(width: 144, height: 144)),
        let data = image.jpegData(compressionQuality: 0.8) else { return nil }
  try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  do { try data.write(to: file, options: .atomic) } catch { return nil }
  return file.absoluteString
}

private func words(_ title: String, _ artist: String) -> String {
  "\(title.lowercased())\n\(artist.lowercased())"
}

// A MusicKit playlist is taken for the same one only if the IDs are equal, or if it alone has this
// name and these songs in this order.
private func checkCovers() async throws -> [CoverRow] {
  let playlists = try libraryPlaylists()
  let kit = try await MusicLibraryRequest<MusicKit.Playlist>().response().items
  var rows: [CoverRow] = []
  for playlist in playlists {
    let row = CoverRow()
    row.id = String(playlist.persistentID)
    row.name = playlist.name ?? ""
    let items = playlist.items
    row.cover = items.lazy.compactMap { coverFile(of: $0) }.first
    let mine = librarySongs(in: playlist).map { words($0.title, $0.artist) }
    let named = kit.filter { $0.name == row.name }
    row.sameName = named.count
    var alike: [String] = []
    for candidate in named where !mine.isEmpty {
      guard var tracks = try await candidate.with([.tracks]).tracks else { continue }
      var theirs = tracks.map { words($0.title, $0.artistName) }
      while tracks.hasNextBatch, let more = try await tracks.nextBatch() {
        tracks = more
        theirs += more.map { words($0.title, $0.artistName) }
      }
      if theirs == mine { alike.append(candidate.id.rawValue) }
    }
    row.sameSongs = alike.count
    row.sameId = kit.contains { $0.id.rawValue == row.id }
    let twins = playlists.filter { $0.name == playlist.name }.count
    row.kitId = row.sameId ? row.id : (alike.count == 1 && twins == 1 ? alike.first : nil)
    rows.append(row)
  }
  return rows
}
