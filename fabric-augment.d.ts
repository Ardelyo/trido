// Trido's own props on fabric objects (ids, widget placeholders, mindmap connectors).
// Declaration merging into @types/fabric so `new fab.Rect({ id, isDomPlaceholder })` type-checks.
import 'fabric/fabric-impl';

declare module 'fabric/fabric-impl' {
  interface IObjectOptions {
    id?: string;
    zIndex?: number;
    isDomPlaceholder?: boolean;
    mindmapConnector?: boolean;
    touchCornerSize?: number;
  }
}
