import { expect } from "expect"
import type {
  TextEditor,
  TextEditorDecorationType,
} from "vscode"

import { textEditorDecorationMap } from "./cache.js"
import { removeUnusedTextEditorDecorations } from "./removeUnusedTextEditorDecorations.js"

const createFakeDecoration = () => {
  const decoration = {
    isDisposed: false,
    dispose: () => {
      decoration.isDisposed = true
    },
  }

  return decoration
}

suite("removeUnusedTextEditorDecorations", () => {
  test("Disposes and forgets the decorations of hidden editors only", () => {
    const visibleEditor = {} as TextEditor
    const hiddenEditor = {} as TextEditor
    const visibleDecoration = createFakeDecoration()
    const hiddenDecoration = createFakeDecoration()

    textEditorDecorationMap.set(
      visibleEditor,
      new Set([
        visibleDecoration as unknown as TextEditorDecorationType,
      ]),
    )
    textEditorDecorationMap.set(
      hiddenEditor,
      new Set([
        hiddenDecoration as unknown as TextEditorDecorationType,
      ]),
    )

    try {
      removeUnusedTextEditorDecorations([visibleEditor])

      expect(hiddenDecoration.isDisposed).toBe(true)
      expect(
        textEditorDecorationMap.has(hiddenEditor),
      ).toBe(false)
      expect(visibleDecoration.isDisposed).toBe(false)
      expect(
        textEditorDecorationMap.has(visibleEditor),
      ).toBe(true)
    } finally {
      textEditorDecorationMap.delete(visibleEditor)
      textEditorDecorationMap.delete(hiddenEditor)
    }
  })
})
