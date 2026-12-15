import type { TextEditor } from "vscode"

import { textEditorDecorationMap } from "./cache.js"
import { removeTextEditorDecorations } from "./removeTextEditorDecorations.js"

export const removeUnusedTextEditorDecorations = (
  editors: readonly TextEditor[],
) => {
  Array.from(textEditorDecorationMap.entries())
    .filter(([editor]) => !editors.includes(editor))
    .forEach(([editor, textEditorDecorations]) => {
      // Each `colorize` call creates decoration types for one editor only, so
      // dispose them here. Otherwise VS Code keeps them until the extension
      // host restarts. An editor that becomes visible again is colorized again.
      removeTextEditorDecorations(textEditorDecorations)

      textEditorDecorationMap.delete(editor)
    })
}
