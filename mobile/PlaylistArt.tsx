// A playlist's real Apple Music cover. Only Apple's own view can draw one, so this is not an Image.
import { requireNativeView } from 'expo';
import { createElement, type ComponentType } from 'react';
import { StyleSheet, type ViewProps } from 'react-native';

type Props = ViewProps & { playlistId: string };
let view: ComponentType<Props> | null = null;
// asked for only when there is something to draw, so a build without the view never asks for it
const nativeView = () => (view ??= requireNativeView<Props>('ApplePlaylistArt'));

export function PlaylistArt({ artId, testID }: { artId: string; testID?: string }) {
  return createElement(nativeView(), { testID, playlistId: artId, style: StyleSheet.absoluteFill });
}
