import { expect } from "expect"
import { mergeMap, Subject, Subscription } from "rxjs"

import { groupTextEditorsUntilHidden } from "./editorChangeEpic.js"

type FakeEditor = {
  id: string
}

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
