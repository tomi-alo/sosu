import ExpoModulesCore
import MusicKit
import SwiftUI

// A library playlist's real cover. MusicKit's links to library pictures are not web links, so only
// Apple's own picture view can draw them.
public class ApplePlaylistArtModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ApplePlaylistArt")

    View(PlaylistArtView.self) {
      Prop("playlistId") { (view: PlaylistArtView, id: String) in
        view.show(id)
      }
    }
  }
}

final class PlaylistArtView: ExpoView {
  private let host = UIHostingController(rootView: AnyView(EmptyView()))
  private var shown = ""

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    host.view.backgroundColor = .clear
    addSubview(host.view)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    host.view.frame = bounds
  }

  func show(_ id: String) {
    shown = id
    host.rootView = AnyView(EmptyView()) // not the last playlist's cover while this one loads
    Task { @MainActor in
      var request = MusicLibraryRequest<MusicKit.Playlist>()
      request.filter(matching: \.id, equalTo: MusicItemID(id))
      guard let artwork = try? await request.response().items.first?.artwork, shown == id else { return }
      host.rootView = AnyView(ArtworkImage(artwork, width: 48))
    }
  }
}
