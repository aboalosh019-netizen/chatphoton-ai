/**
 * Safe, deterministic recursive-descent mathematical expression evaluator.
 * Never uses `eval()` or `new Function()` (zero code-execution risk).
 */

const MAX_EXPRESSION_LENGTH = 1_000;
const MAX_RECURSION_DEPTH = 64;

type MathToken =
  | { readonly type: "number"; readonly value: number }
  | { readonly type: "ident"; readonly name: string }
  | { readonly type: "op"; readonly op: "+" | "-" | "*" | "/" | "%" | "^" }
  | { readonly type: "lparen" }
  | { readonly type: "rparen" }
  | { readonly type: "comma" };

const CONSTANTS: Readonly<Record<string, number>> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
};

const FUNCTIONS: Readonly<Record<string, (...args: number[]) => number>> = {
  sqrt: (x) => {
    if (x < 0) throw new Error("sqrt domain error: negative input.");
    return Math.sqrt(x);
  },
  cbrt: (x) => Math.cbrt(x),
  abs: (x) => Math.abs(x),
  round: (x, decimals = 0) => {
    const factor = Math.pow(10, Math.trunc(decimals));
    return Math.round(x * factor) / factor;
  },
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  trunc: (x) => Math.trunc(x),
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  asin: (x) => Math.asin(x),
  acos: (x) => Math.acos(x),
  atan: (x) => Math.atan(x),
  ln: (x) => {
    if (x <= 0) throw new Error("ln domain error: input must be positive.");
    return Math.log(x);
  },
  log: (x, base = 10) => {
    if (x <= 0 || base <= 0 || base === 1) {
      throw new Error("log domain error: invalid argument or base.");
    }
    return Math.log(x) / Math.log(base);
  },
  log2: (x) => {
    if (x <= 0) throw new Error("log2 domain error: input must be positive.");
    return Math.log2(x);
  },
  exp: (x) => Math.exp(x),
  pow: (base, exp) => Math.pow(base, exp),
  hypot: (...xs) => Math.hypot(...xs),
  min: (...xs) => {
    if (xs.length === 0) throw new Error("min requires at least 1 argument.");
    return Math.min(...xs);
  },
  max: (...xs) => {
    if (xs.length === 0) throw new Error("max requires at least 1 argument.");
    return Math.max(...xs);
  },
};

function tokenizeMath(expr: string): MathToken[] {
  const tokens: MathToken[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i]!;

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === "(") {
      tokens.push({ type: "lparen" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen" });
      i += 1;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma" });
      i += 1;
      continue;
    }

    // Support `**` as exponentiation alias for `^`
    if (ch === "*" && expr[i + 1] === "*") {
      tokens.push({ type: "op", op: "^" });
      i += 2;
      continue;
    }

    if (
      ch === "+" ||
      ch === "-" ||
      ch === "*" ||
      ch === "/" ||
      ch === "%" ||
      ch === "^"
    ) {
      tokens.push({ type: "op", op: ch });
      i += 1;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      const slice = expr.slice(i);
      const match = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(slice);
      if (!match) {
        throw new Error(`Invalid numeric literal near "${slice.slice(0, 12)}".`);
      }
      const value = Number(match[0]);
      if (!Number.isFinite(value)) {
        throw new Error(`Numeric literal out of range: "${match[0]}".`);
      }
      tokens.push({ type: "number", value });
      i += match[0].length;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      const slice = expr.slice(i);
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(slice);
      if (!match) {
        throw new Error(`Unexpected identifier near "${slice.slice(0, 12)}".`);
      }
      tokens.push({ type: "ident", name: match[0].toLowerCase() });
      i += match[0].length;
      continue;
    }

    throw new Error(`Unsupported character "${ch}" in expression.`);
  }

  return tokens;
}

export type MathEvaluationResult =
  | {
      readonly ok: true;
      readonly result: number;
      readonly formatted: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

export function evaluateMathExpression(rawExpression: string): MathEvaluationResult {
  const trimmed = rawExpression.trim();
  if (!trimmed) {
    return { ok: false, error: "Expression cannot be empty." };
  }
  if (trimmed.length > MAX_EXPRESSION_LENGTH) {
    return {
      ok: false,
      error: `Expression exceeds maximum length of ${MAX_EXPRESSION_LENGTH} characters.`,
    };
  }

  try {
    const tokens = tokenizeMath(trimmed);
    if (tokens.length === 0) {
      return { ok: false, error: "Expression contains no tokens." };
    }

    let cursor = 0;

    const peek = (): MathToken | undefined => tokens[cursor];
    const consume = (): MathToken | undefined => {
      const tok = tokens[cursor];
      cursor += 1;
      return tok;
    };

    const parseAddSub = (depth: number): number => {
      if (depth > MAX_RECURSION_DEPTH) {
        throw new Error("Expression exceeds maximum nesting depth.");
      }
      let left = parseMulDiv(depth + 1);
      while (true) {
        const next = peek();
        if (next?.type === "op" && (next.op === "+" || next.op === "-")) {
          consume();
          const right = parseMulDiv(depth + 1);
          left = next.op === "+" ? left + right : left - right;
          continue;
        }
        break;
      }
      return left;
    };

    const parseMulDiv = (depth: number): number => {
      let left = parseUnary(depth + 1);
      while (true) {
        const next = peek();
        if (
          next?.type === "op" &&
          (next.op === "*" || next.op === "/" || next.op === "%")
        ) {
          consume();
          const right = parseUnary(depth + 1);
          if ((next.op === "/" || next.op === "%") && right === 0) {
            throw new Error("Division or modulo by zero.");
          }
          if (next.op === "*") left *= right;
          else if (next.op === "/") left /= right;
          else left %= right;
          continue;
        }
        break;
      }
      return left;
    };

    const parseUnary = (depth: number): number => {
      if (depth > MAX_RECURSION_DEPTH) {
        throw new Error("Expression exceeds maximum nesting depth.");
      }
      const next = peek();
      if (next?.type === "op" && (next.op === "+" || next.op === "-")) {
        consume();
        const operand = parseUnary(depth + 1);
        return next.op === "-" ? -operand : operand;
      }
      return parsePower(depth + 1);
    };

    const parsePower = (depth: number): number => {
      const base = parsePrimary(depth + 1);
      const next = peek();
      if (next?.type === "op" && next.op === "^") {
        consume();
        const exponent = parseUnary(depth + 1); // right-associative
        return Math.pow(base, exponent);
      }
      return base;
    };

    const parsePrimary = (depth: number): number => {
      if (depth > MAX_RECURSION_DEPTH) {
        throw new Error("Expression exceeds maximum nesting depth.");
      }
      const tok = consume();
      if (!tok) {
        throw new Error("Unexpected end of expression.");
      }

      if (tok.type === "number") {
        return tok.value;
      }

      if (tok.type === "lparen") {
        const inner = parseAddSub(depth + 1);
        const closing = consume();
        if (closing?.type !== "rparen") {
          throw new Error("Missing closing parenthesis ')'.");
        }
        return inner;
      }

      if (tok.type === "ident") {
        if (peek()?.type === "lparen") {
          consume(); // '('
          const fn = FUNCTIONS[tok.name];
          if (!fn) {
            throw new Error(`Unsupported math function "${tok.name}".`);
          }
          const args: number[] = [];
          if (peek()?.type !== "rparen") {
            args.push(parseAddSub(depth + 1));
            while (peek()?.type === "comma") {
              consume();
              args.push(parseAddSub(depth + 1));
            }
          }
          const closeFn = consume();
          if (closeFn?.type !== "rparen") {
            throw new Error(`Missing closing parenthesis after "${tok.name}(...".`);
          }
          return fn(...args);
        }

        const constantValue = CONSTANTS[tok.name];
        if (constantValue === undefined) {
          throw new Error(`Unknown constant or variable "${tok.name}".`);
        }
        return constantValue;
      }

      throw new Error("Unexpected token in expression.");
    };

    const value = parseAddSub(0);
    if (cursor < tokens.length) {
      throw new Error("Unexpected trailing tokens in expression.");
    }

    if (!Number.isFinite(value)) {
      return {
        ok: false,
        error: "Result overflowed or evaluated to a non-finite number.",
      };
    }

    // Normalize -0 and floating-point noise (e.g. 0.1 + 0.2 -> 0.3)
    const normalized = Object.is(value, -0) ? 0 : Number(value.toPrecision(15));
    return {
      ok: true,
      result: normalized,
      formatted: String(normalized),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid mathematical expression.",
    };
  }
}
