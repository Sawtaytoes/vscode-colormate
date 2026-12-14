import { expect } from "expect"
import * as vscode from "vscode"

import { rangesByName } from "./rangesByName.js"

const createStubEditor = (lines: readonly string[]) => {
  let getTextCallCount = 0

  const editor = {
    document: {
      getText: (range: vscode.Range) => {
        getTextCallCount += 1

        return lines[range.start.line].slice(
          range.start.character,
          range.end.character,
        )
      },
    },
  } as unknown as vscode.TextEditor

  return {
    editor,
    getTextCallCount: () => getTextCallCount,
  }
}

suite("rangesByName", () => {
  test("Groups configured semantic tokens by name and skips unconfigured token types", () => {
    const { editor, getTextCallCount } = createStubEditor([
      "const alpha = beta + alpha",
      "",
      "return alpha(beta)",
    ])

    const legend = new vscode.SemanticTokensLegend([
      "keyword",
      "variable",
      "function",
    ])

    const semanticTokens = new vscode.SemanticTokens(
      new Uint32Array(
        [
          // Line 0, col 0, len 5 ("const"), keyword (unconfigured)
          [0, 0, 5, 0, 0],
          // Line 0, col 6, len 5 ("alpha"), variable
          [0, 6, 5, 1, 0],
          // Line 0, col 14, len 4 ("beta"), variable (deltaCol = 8)
          [0, 8, 4, 1, 0],
          // Line 0, col 21, len 5 ("alpha"), variable (deltaCol = 7)
          [0, 7, 5, 1, 0],
          // Line 2, col 0, len 6 ("return"), keyword (unconfigured)
          [2, 0, 6, 0, 0],
          // Line 2, col 7, len 5 ("alpha"), function
          [0, 7, 5, 2, 0],
          // Line 2, col 13, len 4 ("beta"), variable (deltaCol = 6)
          [0, 6, 4, 1, 0],
        ].flat(),
      ),
    )

    const result = rangesByName(
      semanticTokens,
      legend,
      editor,
    )

    expect(Object.keys(result)).toEqual(["alpha", "beta"])
    expect(result.alpha).toEqual([
      new vscode.Range(0, 6, 0, 11),
      new vscode.Range(0, 21, 0, 26),
      new vscode.Range(2, 7, 2, 12),
    ])
    expect(result.beta).toEqual([
      new vscode.Range(0, 14, 0, 18),
      new vscode.Range(2, 13, 2, 17),
    ])
    expect(getTextCallCount()).toBe(5)
  })

  test("Returns an empty record for empty token data", () => {
    const { editor, getTextCallCount } = createStubEditor([
      "const alpha = 1",
    ])

    const result = rangesByName(
      new vscode.SemanticTokens(new Uint32Array()),
      new vscode.SemanticTokensLegend(["variable"]),
      editor,
    )

    expect(result).toEqual({})
    expect(getTextCallCount()).toBe(0)
  })
})
