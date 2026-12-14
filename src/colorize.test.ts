import { unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { performance } from "node:perf_hooks"
import expect from "expect"
import { before } from "mocha"
import vscode from "vscode"

import {
  colorize,
  groupTextMateLineTokens,
  type TextMateLineToken,
} from "./colorize"

const fileContents = `
const someFunction = ({} = {}) => {}
const someFunction2 = ({}) => {}
const someFunction3 = ({}) => {}
const someFunction4 = ({}) => {}
const yoyo = () => {}
const someFunction23 = () => {}
const someFunction20 = () => {}

someFunction
someFunction23
someFunction20
someFunction4

const returnValue = (
  someFunction({
    username: 'admin',
    password: 'password',
  })
)

someFunction() // This is the wrong color in Sublime Text
someFunction2({})

console.log(
  returnValue
)
`

const performanceTest = async () => {
  const filePath = path.join(
    __dirname,
    `./colorizeTest-${Math.random()}.js`,
  )

  await writeFile(filePath, fileContents, "utf-8")

  await vscode.workspace
    .openTextDocument(vscode.Uri.file(filePath))
    .then((doc) => vscode.window.showTextDocument(doc))

  const startTime = performance.now()

  await colorize(
    vscode.window.activeTextEditor as vscode.TextEditor,
  )

  const endTime = performance.now() - startTime

  console.info(
    "`colorize` took",
    endTime.toFixed(2),
    "milliseconds.",
  )

  await vscode.commands.executeCommand(
    "workbench.action.closeActiveEditor",
  )

  await unlink(filePath)

  expect(endTime).toBeLessThan(2000)
}

// The built-in TypeScript server starts on the first JavaScript file and
// takes seconds to answer its first semantic-token request. That start-up
// is not `colorize`'s cost, so wait for it before timing anything.
const semanticTokensWarmUpTimeout = 30_000

const waitForSemanticTokens = async () => {
  const filePath = path.join(
    __dirname,
    `./colorizeWarmUp-${Math.random()}.js`,
  )

  await writeFile(filePath, fileContents, "utf-8")

  const document = await vscode.workspace.openTextDocument(
    vscode.Uri.file(filePath),
  )

  await vscode.window.showTextDocument(document)

  const deadline =
    performance.now() + semanticTokensWarmUpTimeout

  let hasSemanticTokens = false

  while (
    !hasSemanticTokens &&
    performance.now() < deadline
  ) {
    const semanticTokens =
      await vscode.commands.executeCommand<
        vscode.SemanticTokens | undefined
      >(
        "vscode.provideDocumentSemanticTokens",
        document.uri,
      )

    hasSemanticTokens = Boolean(semanticTokens)

    if (!hasSemanticTokens) {
      await new Promise((resolve) => {
        setTimeout(resolve, 250)
      })
    }
  }

  await vscode.commands.executeCommand(
    "workbench.action.closeActiveEditor",
  )

  await unlink(filePath)

  // Without semantic tokens, `colorize` takes its TextMate-only path, and
  // the timing tests below would no longer measure the full pipeline.
  if (!hasSemanticTokens) {
    throw new Error(
      `No semantic tokens within ${semanticTokensWarmUpTimeout} ms.`,
    )
  }
}

suite("colorize", () => {
  before(async () => {
    await vscode.commands.executeCommand(
      "workbench.action.closeActiveEditor",
    )

    await waitForSemanticTokens()
  })

  test(
    "Runs within a given timeframe - try 1",
    performanceTest,
  )

  test(
    "Runs within a given timeframe - try 2",
    performanceTest,
  )

  test(
    "Runs within a given timeframe - try 3",
    performanceTest,
  )

  test(
    "Runs within a given timeframe - try 4",
    performanceTest,
  )

  test(
    "Runs within a given timeframe - try 5",
    performanceTest,
  )

  test(
    "Runs within a given timeframe - try 6",
    performanceTest,
  )

  test(
    "Runs within a given timeframe - try 7",
    performanceTest,
  )

  test(
    "Runs within a given timeframe - try 8",
    performanceTest,
  )

  test(
    "Runs within a given timeframe - try 9",
    performanceTest,
  )

  test(
    "Runs within a given timeframe - try 10",
    performanceTest,
  )
})

suite("groupTextMateLineTokens", () => {
  test("Groups repeated symbols in order without dropping duplicates", () => {
    const firstAlpha: TextMateLineToken = {
      lineNumber: 0,
      symbol: "alpha",
      token: {
        endIndex: 5,
        scopes: [
          "source.ts",
          "variable.other.readwrite.ts",
        ],
        startIndex: 0,
      },
    }
    const beta: TextMateLineToken = {
      lineNumber: 1,
      symbol: "beta",
      token: {
        endIndex: 4,
        scopes: [
          "source.ts",
          "variable.other.readwrite.ts",
        ],
        startIndex: 0,
      },
    }
    const secondAlpha: TextMateLineToken = {
      lineNumber: 2,
      symbol: "alpha",
      token: {
        endIndex: 10,
        scopes: [
          "source.ts",
          "variable.other.readwrite.ts",
        ],
        startIndex: 5,
      },
    }

    const grouped = groupTextMateLineTokens([
      firstAlpha,
      beta,
      secondAlpha,
    ])

    expect(Array.from(grouped.keys())).toEqual([
      "alpha",
      "beta",
    ])
    expect(grouped.get("alpha")).toEqual([
      { lineNumber: 0, token: firstAlpha.token },
      { lineNumber: 2, token: secondAlpha.token },
    ])
    expect(grouped.get("beta")).toEqual([
      { lineNumber: 1, token: beta.token },
    ])
  })

  test("Separates keyword.control.from.ts tokens from identifiers named from", () => {
    const keywordFrom: TextMateLineToken = {
      lineNumber: 0,
      symbol: "from",
      token: {
        endIndex: 20,
        scopes: ["source.ts", "keyword.control.from.ts"],
        startIndex: 16,
      },
    }
    const variableFrom: TextMateLineToken = {
      lineNumber: 1,
      symbol: "from",
      token: {
        endIndex: 10,
        scopes: [
          "source.ts",
          "variable.other.readwrite.ts",
        ],
        startIndex: 6,
      },
    }

    const grouped = groupTextMateLineTokens([
      keywordFrom,
      variableFrom,
    ])

    expect(Array.from(grouped.keys())).toEqual([
      "keyword.control.from.ts",
      "from",
    ])
    expect(grouped.get("keyword.control.from.ts")).toEqual([
      { lineNumber: 0, token: keywordFrom.token },
    ])
    expect(grouped.get("from")).toEqual([
      { lineNumber: 1, token: variableFrom.token },
    ])
  })

  test("Handles large numbers of occurrences for a single symbol", () => {
    const tokenCount = 5000
    const tokens: TextMateLineToken[] = []

    for (let index = 0; index < tokenCount; index++) {
      tokens.push({
        lineNumber: index,
        symbol: "repeatedIdentifier",
        token: {
          endIndex: 18,
          scopes: [
            "source.ts",
            "variable.other.readwrite.ts",
          ],
          startIndex: 0,
        },
      })
    }

    const grouped = groupTextMateLineTokens(tokens)
    const entries = grouped.get("repeatedIdentifier")

    expect(entries).toHaveLength(tokenCount)
    expect(entries?.[0].lineNumber).toBe(0)
    expect(entries?.[tokenCount - 1].lineNumber).toBe(
      tokenCount - 1,
    )
  })
})
