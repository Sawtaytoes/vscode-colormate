import {
  concatAll,
  concatMap,
  debounceTime,
  filter,
  from,
  fromEventPattern,
  groupBy,
  map,
  merge,
  mergeMap,
  type Observable,
  scan,
  share,
  startWith,
} from "rxjs"
import {
  type ColorTheme,
  type ConfigurationChangeEvent,
  type Disposable,
  type TextEditor,
  window,
  workspace,
} from "vscode"

import { catchEpicError } from "./catchEpicError"
import { colorize } from "./colorize"
import {
  extensionContextsSlice,
  extensionContextsState,
} from "./extensionContextsState.js"

export const getNewlyVisibleTextEditors = <Editor>(
  initialVisibleTextEditors: readonly Editor[],
  visibleTextEditors$: Observable<readonly Editor[]>,
): Observable<Editor> =>
  visibleTextEditors$.pipe(
    startWith(initialVisibleTextEditors),
    scan(
      (
        state: {
          newlyVisibleTextEditors: Editor[]
          visibleTextEditors: Set<Editor>
        },
        currentVisibleTextEditors,
      ) => {
        const nextVisibleTextEditors = new Set(
          currentVisibleTextEditors,
        )
        const newlyVisibleTextEditors: Editor[] = []

        for (const textEditor of nextVisibleTextEditors) {
          if (!state.visibleTextEditors.has(textEditor)) {
            newlyVisibleTextEditors.push(textEditor)
          }
        }

        return {
          newlyVisibleTextEditors,
          visibleTextEditors: nextVisibleTextEditors,
        }
      },
      {
        newlyVisibleTextEditors: [] as Editor[],
        visibleTextEditors: new Set<Editor>(),
      },
    ),
    concatMap(({ newlyVisibleTextEditors }) =>
      from(newlyVisibleTextEditors),
    ),
  )

export const groupTextEditorsUntilHidden = <Editor>(
  visibleTextEditors$: Observable<readonly Editor[]>,
) =>
  groupBy<Editor, Editor>((textEditor) => textEditor, {
    duration: (group$) =>
      visibleTextEditors$.pipe(
        filter(
          (visibleTextEditors) =>
            !visibleTextEditors.includes(group$.key),
        ),
      ),
  })

export const editorChangeEpic = () => {
  const visibleTextEditors$ = fromEventPattern<
    readonly TextEditor[]
  >(
    (handler) =>
      window.onDidChangeVisibleTextEditors(handler),
    (_handler, disposable: Disposable) => {
      disposable.dispose()
    },
  ).pipe(share())

  return extensionContextsState.action$.pipe(
    filter(
      extensionContextsSlice.actions.addExtensionContext
        .match,
    ),
    concatMap(({ payload: extensionContext }) =>
      merge(
        getNewlyVisibleTextEditors(
          window.visibleTextEditors,
          visibleTextEditors$,
        ),
        fromEventPattern<TextEditor | undefined>(
          (handler) => {
            extensionContext.subscriptions.push(
              window.onDidChangeActiveTextEditor(handler),
            )
          },
        ),
        fromEventPattern<TextEditor | undefined>(
          (handler) => {
            extensionContext.subscriptions.push(
              workspace.onDidChangeTextDocument(handler),
            )
          },
        ).pipe(
          map((textDocumentChangeEvent) =>
            textDocumentChangeEvent?.document.uri.toString(),
          ),
          concatMap((textDocumentUri) =>
            from(window.visibleTextEditors).pipe(
              filter(
                (textEditor) =>
                  textEditor?.document.uri.toString() ===
                  textDocumentUri,
              ),
            ),
          ),
        ),
        merge(
          fromEventPattern<ColorTheme>((handler) => {
            extensionContext.subscriptions.push(
              window.onDidChangeActiveColorTheme(handler),
            )
          }),
          fromEventPattern<ConfigurationChangeEvent>(
            (handler) => {
              extensionContext.subscriptions.push(
                workspace.onDidChangeConfiguration(handler),
              )
            },
          ).pipe(
            filter((configurationChangeEvent) =>
              configurationChangeEvent.affectsConfiguration(
                "colormate",
              ),
            ),
          ),
        ).pipe(
          map(() => window.visibleTextEditors),
          concatAll(),
        ),
      ),
    ),
    filter(Boolean),
    groupTextEditorsUntilHidden(visibleTextEditors$),
    mergeMap((group$) =>
      group$.pipe(
        debounceTime(250),
        filter((textEditor) =>
          window.visibleTextEditors.includes(textEditor),
        ),
        concatMap((textEditor) =>
          from(colorize(textEditor)).pipe(
            // Catch per-editor so one failed `colorize` is logged and skipped
            // instead of completing the whole epic and permanently killing
            // colorization for this extension host until reload.
            catchEpicError(editorChangeEpic.name),
          ),
        ),
      ),
    ),
    catchEpicError(editorChangeEpic.name),
  )
}
