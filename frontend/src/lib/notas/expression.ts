export type ExpressionNode =
  | { type: "number"; value: number }
  | { type: "variable"; name: string }
  | { type: "unary"; operator: "+" | "-"; value: ExpressionNode }
  | { type: "binary"; operator: "+" | "-" | "*" | "/"; left: ExpressionNode; right: ExpressionNode }
  | { type: "call"; name: "MIN" | "MAX"; args: ExpressionNode[] }

type Token = { type: "number" | "identifier" | "operator" | "eof"; value: string }

export class FormulaSyntaxError extends Error {
  constructor(message: string) { super(message); this.name = "FormulaSyntaxError" }
}

function tokenize(source: string): Token[] {
  if (source.length > 2000) throw new FormulaSyntaxError("La fórmula excede el tamaño permitido.")
  source = source.trim()
    .replace(/^[A-Z_][A-Z0-9_]*\s*=\s*/i, "")
    .replace(/[×]/g, "*").replace(/[÷]/g, "/").replace(/[−–]/g, "-")
    .replace(/[\[\{]/g, "(").replace(/[\]\}]/g, ")")
    .replace(/[;.]\s*$/, "")
  let functionDepth = 0
  const decimalNormalized: string[] = []
  for (let cursor = 0; cursor < source.length; cursor += 1) {
    const character = source[cursor]
    if (character === "(" && /(?:MIN|MAX)\s*$/i.test(source.slice(0, cursor))) functionDepth += 1
    else if (character === ")" && functionDepth > 0) functionDepth -= 1
    if (character === "," && functionDepth === 0 && /\d/.test(source[cursor - 1] ?? "") && /\d/.test(source[cursor + 1] ?? "")) decimalNormalized.push(".")
    else decimalNormalized.push(character)
  }
  source = decimalNormalized.join("")
  const tokens: Token[] = []
  let index = 0
  while (index < source.length) {
    const character = source[index]
    if (/\s/.test(character)) { index += 1; continue }
    if (/[0-9]/.test(character) || (character === "." && /[0-9]/.test(source[index + 1] ?? ""))) {
      const start = index
      while (/[0-9]/.test(source[index] ?? "")) index += 1
      if (source[index] === "." && /[0-9]/.test(source[index + 1] ?? "")) {
        index += 1
        while (/[0-9]/.test(source[index] ?? "")) index += 1
      } else if (source[index] === "." && !/[A-Za-z_]/.test(source[index + 1] ?? "")) {
        index += 1
      }
      const value = source.slice(start, index)
      tokens.push({ type: "number", value })
      continue
    }
    if (/[A-Za-z_]/.test(character)) {
      const start = index++
      while (/[A-Za-z0-9_]/.test(source[index] ?? "")) index += 1
      tokens.push({ type: "identifier", value: source.slice(start, index).toUpperCase() })
      continue
    }
    if (character === "." && tokens.at(-1)?.type === "number" && /[A-Za-z_]/.test(source[index + 1] ?? "")) {
      tokens.push({ type: "operator", value: "*" })
      index += 1
      continue
    }
    if ("+-*/(),".includes(character)) {
      tokens.push({ type: "operator", value: character })
      index += 1
      continue
    }
    throw new FormulaSyntaxError(`Carácter no permitido en la fórmula: ${character}`)
  }
  for (let cursor = 1; cursor < tokens.length; cursor += 1) {
    const previous = tokens[cursor - 1]
    const next = tokens[cursor]
    const previousCanEnd = previous.type === "number" || previous.type === "identifier" || previous.value === ")"
    const nextCanStart = next.type === "number" || next.type === "identifier" || next.value === "("
    const isFunctionCall = previous.type === "identifier" && (previous.value === "MIN" || previous.value === "MAX") && next.value === "("
    if (previousCanEnd && nextCanStart && !isFunctionCall && !(previous.type === "number" && next.type === "number")) tokens.splice(cursor++, 0, { type: "operator", value: "*" })
  }
  tokens.push({ type: "eof", value: "" })
  return tokens
}

class Parser {
  private index = 0
  constructor(private readonly tokens: Token[]) {}
  private get current() { return this.tokens[this.index] }
  private accept(value: string) { if (this.current.value !== value) return false; this.index += 1; return true }
  private expect(value: string) { if (!this.accept(value)) throw new FormulaSyntaxError(`Se esperaba '${value}'.`) }

  parse(): ExpressionNode {
    const node = this.additive()
    if (this.current.type !== "eof") throw new FormulaSyntaxError("Hay contenido extra al final de la fórmula.")
    return node
  }

  private additive(): ExpressionNode {
    let node = this.multiplicative()
    while (this.current.value === "+" || this.current.value === "-") {
      const operator = this.current.value as "+" | "-"
      this.index += 1
      node = { type: "binary", operator, left: node, right: this.multiplicative() }
    }
    return node
  }

  private multiplicative(): ExpressionNode {
    let node = this.unary()
    while (this.current.value === "*" || this.current.value === "/") {
      const operator = this.current.value as "*" | "/"
      this.index += 1
      node = { type: "binary", operator, left: node, right: this.unary() }
    }
    return node
  }

  private unary(): ExpressionNode {
    if (this.accept("+")) return { type: "unary", operator: "+", value: this.unary() }
    if (this.accept("-")) return { type: "unary", operator: "-", value: this.unary() }
    return this.primary()
  }

  private primary(): ExpressionNode {
    if (this.accept("(")) {
      const node = this.additive()
      this.expect(")")
      return node
    }
    const token = this.current
    if (token.type === "number") {
      this.index += 1
      const value = Number(token.value)
      if (!Number.isFinite(value)) throw new FormulaSyntaxError("Número inválido.")
      return { type: "number", value }
    }
    if (token.type === "identifier") {
      this.index += 1
      if (token.value === "MIN" || token.value === "MAX") {
        this.expect("(")
        const args = [this.additive()]
        while (this.accept(",")) args.push(this.additive())
        this.expect(")")
        if (args.length < 1) throw new FormulaSyntaxError(`${token.value} requiere argumentos.`)
        return { type: "call", name: token.value, args }
      }
      return { type: "variable", name: token.value }
    }
    throw new FormulaSyntaxError("Se esperaba un número, variable o paréntesis.")
  }
}

export function parseExpression(source: string): ExpressionNode {
  return new Parser(tokenize(source)).parse()
}

export function evaluateExpression(nodeOrSource: ExpressionNode | string, values: Record<string, number>): number {
  const node = typeof nodeOrSource === "string" ? parseExpression(nodeOrSource) : nodeOrSource
  const visit = (current: ExpressionNode): number => {
    if (current.type === "number") return current.value
    if (current.type === "variable") {
      const value = values[current.name]
      if (typeof value !== "number" || !Number.isFinite(value)) throw new FormulaSyntaxError(`Falta el valor de ${current.name}.`)
      return value
    }
    if (current.type === "unary") return current.operator === "-" ? -visit(current.value) : visit(current.value)
    if (current.type === "binary") {
      const left = visit(current.left)
      const right = visit(current.right)
      if (current.operator === "+") return left + right
      if (current.operator === "-") return left - right
      if (current.operator === "*") return left * right
      if (right === 0) throw new FormulaSyntaxError("La fórmula divide entre cero.")
      return left / right
    }
    const evaluated = current.args.map(visit)
    return current.name === "MIN" ? Math.min(...evaluated) : Math.max(...evaluated)
  }
  const value = visit(node)
  if (!Number.isFinite(value)) throw new FormulaSyntaxError("La fórmula no produjo un valor finito.")
  return value
}

export function expressionVariables(nodeOrSource: ExpressionNode | string): string[] {
  const node = typeof nodeOrSource === "string" ? parseExpression(nodeOrSource) : nodeOrSource
  const variables = new Set<string>()
  const visit = (current: ExpressionNode) => {
    if (current.type === "variable") variables.add(current.name)
    else if (current.type === "unary") visit(current.value)
    else if (current.type === "binary") { visit(current.left); visit(current.right) }
    else if (current.type === "call") current.args.forEach(visit)
  }
  visit(node)
  return [...variables]
}

export function minimumGroups(source: string): string[][] {
  const node = parseExpression(source)
  const groups: string[][] = []
  const visit = (current: ExpressionNode) => {
    if (current.type === "call") {
      if (current.name === "MIN") groups.push(current.args.flatMap((argument) => expressionVariables(argument)))
      current.args.forEach(visit)
    } else if (current.type === "binary") { visit(current.left); visit(current.right) }
    else if (current.type === "unary") visit(current.value)
  }
  visit(node)
  return groups
}
