// ---------------------------------------------------------------------------
// Guidance module barrel export.
// ---------------------------------------------------------------------------

export { GuidanceController } from "./guidanceController.js"
export type { GuidanceState } from "./guidanceController.js"

export {
  computeDecorationEntries,
  computePhantomText,
  groupByFile,
} from "./decorations.js"
export type { DecorationEntry } from "./decorations.js"

export { DecorationManager } from "./decorationManager.js"
export { GuidanceHoverProvider, registerHoverProvider } from "./hoverProvider.js"
export { GuidanceCodeLensProvider, registerCodeLensProvider } from "./codeLensProvider.js"
export { registerCursorFollower } from "./cursorFollower.js"
export {
  PeekNotesContentProvider,
  peekStepNotes,
  registerPeekStepNotes,
  PEEK_NOTES_SCHEME,
} from "./peekStepNotes.js"
