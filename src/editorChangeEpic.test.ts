import { unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { expect } from "expect"
import { mergeMap, Subject, Subscription } from "rxjs"
import vscode from "vscode"

import { textEditorDecorationMap } from "./cache.js"
import { startColorizing } from "./colorizeLifecycle.js"
import {
  editorChangeEpic,
  getNewlyVisibleTextEditors,
  groupTextEditorsUntilHidden,
} from "./editorChangeEpic.js"
import {
  addExtensionContext,
  extensionContextsState,
} from "./extensionContextsState.js"
import { removeAllTextEditorDecorations } from "./removeAllTextEditorDecorations.js"

type FakeEditor = {
  id: string
}

const sampleJson = `{
  "firstProperty": 1,
  "secondProperty": 2
}
`

const createTempJsonFile = async (prefix: string) => {
  const filePath = path.join(
    __dirname,
    `./${prefix}-${Math.random()}.json`,
  )

  await writeFile(filePath, sampleJson, "utf-8")

  return filePath
}

// VS Code's real ExtensionContext is a class instance, which Immer does not
// freeze when stored in `extensionContextsState`. A plain object literal would
// have its `subscriptions` array frozen by Redux Toolkit's Immer middleware.
class TestExtensionContext {
  extensionUri: vscode.Uri
  subscriptions: vscode.Disposable[]

  constructor(
    extensionUri: vscode.Uri,
    subscriptions: vscode.Disposable[],
  ) {
    this.extensionUri = extensionUri
    this.subscriptions = subscriptions
  }
}

const waitForCondition = async (
  predicate: () => boolean,
  description: string,
  timeoutMs = 30_000,
) => {
  const deadline = Date.now() + timeoutMs

  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out after ${timeoutMs} ms waiting for: ${description}`,
      )
    }

    await new Promise((resolve) => {
      setTimeout(resolve, 50)
    })
  }
}

const findTabByUri = (targetUri: vscode.Uri) => {
  const targetUriString = targetUri.toString()

  for (const tabGroup of vscode.window.tabGroups.all) {
    for (const tab of tabGroup.tabs) {
      if (
        tab.input instanceof vscode.TabInputText &&
        tab.input.uri.toString() === targetUriString
      ) {
        return tab
      }
    }
  }

  return undefined
}

suite("getNewlyVisibleTextEditors", () => {
  test("Emits initially visible editors once without duplicates", () => {
    const firstEditor: FakeEditor = { id: "first" }
    const secondEditor: FakeEditor = { id: "second" }
    const visibleTextEditors$ = new Subject<
      readonly FakeEditor[]
    >()
    const emissions: FakeEditor[] = []

    const subscription = getNewlyVisibleTextEditors(
      [firstEditor, secondEditor, firstEditor],
      visibleTextEditors$,
    ).subscribe((editor) => {
      emissions.push(editor)
    })

    expect(emissions).toEqual([firstEditor, secondEditor])
    expect(visibleTextEditors$.observed).toBe(true)

    subscription.unsubscribe()

    expect(visibleTextEditors$.observed).toBe(false)
  })

  test("Emits only newly visible editors and skips unchanged or hidden ones", () => {
    const firstEditor: FakeEditor = { id: "first" }
    const secondEditor: FakeEditor = { id: "second" }
    const thirdEditor: FakeEditor = { id: "third" }
    const visibleTextEditors$ = new Subject<
      readonly FakeEditor[]
    >()
    const emissions: FakeEditor[] = []

    const subscription = getNewlyVisibleTextEditors(
      [firstEditor, secondEditor],
      visibleTextEditors$,
    ).subscribe((editor) => {
      emissions.push(editor)
    })

    emissions.length = 0

    // No change in visible editors: emit nothing.
    visibleTextEditors$.next([firstEditor, secondEditor])
    expect(emissions).toEqual([])

    // Replace second with third: emit only third, never first.
    visibleTextEditors$.next([firstEditor, thirdEditor])
    expect(emissions).toEqual([thirdEditor])

    // Hide third: emit nothing.
    visibleTextEditors$.next([firstEditor])
    expect(emissions).toEqual([thirdEditor])

    // Show second again after it was hidden: emit second.
    visibleTextEditors$.next([firstEditor, secondEditor])
    expect(emissions).toEqual([thirdEditor, secondEditor])

    subscription.unsubscribe()
  })

  test("Coordinates with groupTextEditorsUntilHidden across hide and reveal", () => {
    const firstEditor: FakeEditor = { id: "first" }
    const secondEditor: FakeEditor = { id: "second" }
    const visibleTextEditors$ = new Subject<
      readonly FakeEditor[]
    >()

    const groups: {
      emissions: FakeEditor[]
      isCompleted: boolean
      key: FakeEditor
    }[] = []

    const subscriptions = new Subscription()

    subscriptions.add(
      getNewlyVisibleTextEditors(
        [firstEditor, secondEditor],
        visibleTextEditors$,
      )
        .pipe(
          groupTextEditorsUntilHidden(visibleTextEditors$),
        )
        .subscribe((group$) => {
          const record = {
            emissions: [] as FakeEditor[],
            isCompleted: false,
            key: group$.key,
          }

          groups.push(record)

          subscriptions.add(
            group$.subscribe({
              complete: () => {
                record.isCompleted = true
              },
              next: (editor) => {
                record.emissions.push(editor)
              },
            }),
          )
        }),
    )

    expect(groups).toHaveLength(2)
    expect(groups[0].key).toBe(firstEditor)
    expect(groups[1].key).toBe(secondEditor)

    // Hide second editor: second's group completes; first stays open with no extra emission.
    visibleTextEditors$.next([firstEditor])

    expect(groups[0].isCompleted).toBe(false)
    expect(groups[0].emissions).toEqual([firstEditor])
    expect(groups[1].isCompleted).toBe(true)

    // Reveal second editor again: starts a fresh group without re-emitting first.
    visibleTextEditors$.next([firstEditor, secondEditor])

    expect(groups).toHaveLength(3)
    expect(groups[0].emissions).toEqual([firstEditor])
    expect(groups[2].key).toBe(secondEditor)
    expect(groups[2].emissions).toEqual([secondEditor])
    expect(groups[2].isCompleted).toBe(false)

    subscriptions.unsubscribe()
    expect(visibleTextEditors$.observed).toBe(false)
  })
})

suite("groupTextEditorsUntilHidden", () => {
  test("Keeps an editor group open while visible and completes it when hidden", () => {
    const firstEditor: FakeEditor = { id: "first" }
    const secondEditor: FakeEditor = { id: "second" }

    const editorEvents$ = new Subject<FakeEditor>()
    const visibleTextEditors$ = new Subject<
      readonly FakeEditor[]
    >()

    const groups: {
      emissions: FakeEditor[]
      isCompleted: boolean
      key: FakeEditor
    }[] = []

    const subscriptions = new Subscription()

    subscriptions.add(
      editorEvents$
        .pipe(
          groupTextEditorsUntilHidden(visibleTextEditors$),
        )
        .subscribe((group$) => {
          const record = {
            emissions: [] as FakeEditor[],
            isCompleted: false,
            key: group$.key,
          }

          groups.push(record)

          subscriptions.add(
            group$.subscribe({
              complete: () => {
                record.isCompleted = true
              },
              next: (editor) => {
                record.emissions.push(editor)
              },
            }),
          )
        }),
    )

    editorEvents$.next(firstEditor)

    expect(groups).toHaveLength(1)
    expect(groups[0].key).toBe(firstEditor)
    expect(groups[0].emissions).toEqual([firstEditor])
    expect(groups[0].isCompleted).toBe(false)
    expect(visibleTextEditors$.observed).toBe(true)

    // Still visible alongside another editor: keep the same group alive.
    visibleTextEditors$.next([firstEditor, secondEditor])
    editorEvents$.next(firstEditor)

    expect(groups).toHaveLength(1)
    expect(groups[0].emissions).toEqual([
      firstEditor,
      firstEditor,
    ])
    expect(groups[0].isCompleted).toBe(false)

    // Removed from visible editors: complete and evict the group.
    visibleTextEditors$.next([secondEditor])

    expect(groups[0].isCompleted).toBe(true)
    expect(visibleTextEditors$.observed).toBe(false)

    // Re-emitting the same editor starts a fresh group rather than reusing a leaked one.
    editorEvents$.next(firstEditor)

    expect(groups).toHaveLength(2)
    expect(groups[1].key).toBe(firstEditor)
    expect(groups[1].emissions).toEqual([firstEditor])
    expect(groups[1].isCompleted).toBe(false)

    subscriptions.unsubscribe()
  })

  test("Unsubscribes from visibleTextEditors$ when disposed", () => {
    const editor: FakeEditor = { id: "editor" }
    const editorEvents$ = new Subject<FakeEditor>()
    const visibleTextEditors$ = new Subject<
      readonly FakeEditor[]
    >()

    const subscription = editorEvents$
      .pipe(
        groupTextEditorsUntilHidden(visibleTextEditors$),
        mergeMap((group$) => group$),
      )
      .subscribe()

    editorEvents$.next(editor)

    expect(visibleTextEditors$.observed).toBe(true)

    subscription.unsubscribe()

    expect(visibleTextEditors$.observed).toBe(false)
  })
})

suite("editorChangeEpic", () => {
  test("Colorizes an editor revealed in an unfocused group without re-colorizing the focused group", async () => {
    startColorizing()
    removeAllTextEditorDecorations()

    await vscode.commands.executeCommand(
      "workbench.action.closeAllEditors",
    )

    const focusedGroupFilePath = await createTempJsonFile(
      "editorChange-focused",
    )
    const hiddenTabFilePath = await createTempJsonFile(
      "editorChange-hidden",
    )
    const coveringTabFilePath = await createTempJsonFile(
      "editorChange-covering",
    )

    const mockSubscriptions: vscode.Disposable[] = []
    let epicSubscription: Subscription | undefined

    try {
      const focusedGroupDoc =
        await vscode.workspace.openTextDocument(
          vscode.Uri.file(focusedGroupFilePath),
        )
      const hiddenTabDoc =
        await vscode.workspace.openTextDocument(
          vscode.Uri.file(hiddenTabFilePath),
        )
      const coveringTabDoc =
        await vscode.workspace.openTextDocument(
          vscode.Uri.file(coveringTabFilePath),
        )

      await vscode.window.showTextDocument(
        focusedGroupDoc,
        {
          preview: false,
          viewColumn: vscode.ViewColumn.One,
        },
      )

      await vscode.window.showTextDocument(hiddenTabDoc, {
        preview: false,
        viewColumn: vscode.ViewColumn.Two,
      })

      await vscode.window.showTextDocument(coveringTabDoc, {
        preview: false,
        viewColumn: vscode.ViewColumn.Two,
      })

      await vscode.window.showTextDocument(
        focusedGroupDoc,
        {
          preserveFocus: false,
          preview: false,
          viewColumn: vscode.ViewColumn.One,
        },
      )

      const focusedEditor =
        vscode.window.visibleTextEditors.find(
          (editor) =>
            editor.document.uri.toString() ===
            focusedGroupDoc.uri.toString(),
        )
      const coveringEditor =
        vscode.window.visibleTextEditors.find(
          (editor) =>
            editor.document.uri.toString() ===
            coveringTabDoc.uri.toString(),
        )

      expect(focusedEditor).toBeDefined()
      expect(coveringEditor).toBeDefined()
      expect(
        vscode.window.visibleTextEditors.some(
          (editor) =>
            editor.document.uri.toString() ===
            hiddenTabDoc.uri.toString(),
        ),
      ).toBe(false)
      expect(
        vscode.window.activeTextEditor?.document.uri.toString(),
      ).toBe(focusedGroupDoc.uri.toString())

      epicSubscription = editorChangeEpic().subscribe()

      const mockExtensionContext = new TestExtensionContext(
        vscode.Uri.parse(
          `colormate-test://editor-change-epic/${Math.random()}`,
        ),
        mockSubscriptions,
      ) as unknown as vscode.ExtensionContext

      extensionContextsState.dispatch(
        addExtensionContext(mockExtensionContext),
      )

      await waitForCondition(
        () =>
          (focusedEditor
            ? (textEditorDecorationMap.get(focusedEditor)
                ?.size ?? 0) > 0
            : false) &&
          (coveringEditor
            ? (textEditorDecorationMap.get(coveringEditor)
                ?.size ?? 0) > 0
            : false),
        "initial visible editors in both groups to be colorized",
      )

      // Let any pending activation debounce settle before snapshotting
      // the focused editor's decorations.
      await new Promise((resolve) => {
        setTimeout(resolve, 350)
      })

      const focusedDecorationsBefore =
        textEditorDecorationMap.get(
          focusedEditor as vscode.TextEditor,
        )

      expect(
        focusedDecorationsBefore?.size,
      ).toBeGreaterThan(0)

      const coveringTab = findTabByUri(coveringTabDoc.uri)

      expect(coveringTab).toBeDefined()

      await vscode.window.tabGroups.close(
        coveringTab as vscode.Tab,
      )

      let revealedEditor: vscode.TextEditor | undefined

      await waitForCondition(() => {
        revealedEditor =
          vscode.window.visibleTextEditors.find(
            (editor) =>
              editor.document.uri.toString() ===
              hiddenTabDoc.uri.toString(),
          )

        return (
          revealedEditor !== undefined &&
          (textEditorDecorationMap.get(revealedEditor)
            ?.size ?? 0) > 0
        )
      }, "revealed editor in unfocused group to get decorations")

      expect(revealedEditor).toBeDefined()
      expect(
        vscode.window.activeTextEditor?.document.uri.toString(),
      ).toBe(focusedGroupDoc.uri.toString())
      expect(
        textEditorDecorationMap.get(
          revealedEditor as vscode.TextEditor,
        )?.size,
      ).toBeGreaterThan(0)

      // Wait past the 250ms debounce to confirm the unchanged focused editor
      // was not re-colorized when the unfocused group changed.
      await new Promise((resolve) => {
        setTimeout(resolve, 350)
      })

      expect(
        textEditorDecorationMap.get(
          focusedEditor as vscode.TextEditor,
        ),
      ).toBe(focusedDecorationsBefore)
    } finally {
      epicSubscription?.unsubscribe()

      for (const disposable of mockSubscriptions) {
        disposable.dispose()
      }

      removeAllTextEditorDecorations()

      await vscode.commands.executeCommand(
        "workbench.action.closeAllEditors",
      )

      await Promise.allSettled([
        unlink(focusedGroupFilePath),
        unlink(hiddenTabFilePath),
        unlink(coveringTabFilePath),
      ])
    }
  })

  test("Re-colorizes on ColorMate setting changes and ignores unrelated setting changes", async () => {
    startColorizing()
    removeAllTextEditorDecorations()

    await vscode.commands.executeCommand(
      "workbench.action.closeAllEditors",
    )

    const filePath = await createTempJsonFile(
      "editorChange-configuration",
    )

    const mockSubscriptions: vscode.Disposable[] = []
    let epicSubscription: Subscription | undefined

    const colormateConfiguration =
      vscode.workspace.getConfiguration("colormate")
    const editorConfiguration =
      vscode.workspace.getConfiguration("editor")

    // Clear values a killed earlier run could have left in the persistent
    // test user-data folder.
    await editorConfiguration.update(
      "tabSize",
      undefined,
      vscode.ConfigurationTarget.Global,
    )
    await colormateConfiguration.update(
      "darkTheme.lighting",
      undefined,
      vscode.ConfigurationTarget.Global,
    )

    try {
      const editor = await vscode.window.showTextDocument(
        await vscode.workspace.openTextDocument(
          vscode.Uri.file(filePath),
        ),
        { preview: false },
      )

      epicSubscription = editorChangeEpic().subscribe()

      extensionContextsState.dispatch(
        addExtensionContext(
          new TestExtensionContext(
            vscode.Uri.parse(
              `colormate-test://editor-change-epic/${Math.random()}`,
            ),
            mockSubscriptions,
          ) as unknown as vscode.ExtensionContext,
        ),
      )

      await waitForCondition(
        () =>
          (textEditorDecorationMap.get(editor)?.size ?? 0) >
          0,
        "initial editor to be colorized",
      )

      // Let any pending activation debounce settle.
      await new Promise((resolve) => {
        setTimeout(resolve, 350)
      })

      const decorationsBefore =
        textEditorDecorationMap.get(editor)

      await editorConfiguration.update(
        "tabSize",
        7,
        vscode.ConfigurationTarget.Global,
      )

      // Wait past the 250ms debounce: an unrelated setting must not
      // re-colorize, so `colorize` must not replace the decoration set.
      await new Promise((resolve) => {
        setTimeout(resolve, 350)
      })

      expect(textEditorDecorationMap.get(editor)).toBe(
        decorationsBefore,
      )

      await colormateConfiguration.update(
        "darkTheme.lighting",
        40,
        vscode.ConfigurationTarget.Global,
      )

      await waitForCondition(
        () =>
          textEditorDecorationMap.get(editor) !==
            undefined &&
          textEditorDecorationMap.get(editor) !==
            decorationsBefore,
        "a ColorMate setting change to re-colorize the editor",
      )
    } finally {
      epicSubscription?.unsubscribe()

      for (const disposable of mockSubscriptions) {
        disposable.dispose()
      }

      await editorConfiguration.update(
        "tabSize",
        undefined,
        vscode.ConfigurationTarget.Global,
      )

      await colormateConfiguration.update(
        "darkTheme.lighting",
        undefined,
        vscode.ConfigurationTarget.Global,
      )

      removeAllTextEditorDecorations()

      await vscode.commands.executeCommand(
        "workbench.action.closeAllEditors",
      )

      await unlink(filePath).catch(() => undefined)
    }
  })
})
