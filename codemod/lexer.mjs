/**
 * A small JavaScript/TypeScript scanner: enough to tell code from comments, strings,
 * templates and regular expressions. It yields { type, value, start, end } where type is
 * "word", "string", "comment" or "punct".
 */
const REGEX_BEFORE = new Set([..."(,=:[!&|?{};+-*%~^<>", "return", "typeof", "case", "in", "of", "do", "else", "void", "delete", "throw", "await", "yield"]);

export function* tokenize(code) {
  let i = 0;
  let previous = ";";
  const templates = []; // Brace depth of each open `${`.

  const token = (type, start, end, value = code.slice(start, end)) => {
    if (type !== "comment") previous = type === "string" ? "string" : value;
    return { type, value, start, end };
  };

  /** Reads template text up to "`" or "${". */
  const templateText = (start) => {
    let j = start;
    while (j < code.length && code[j] !== "`" && !(code[j] === "$" && code[j + 1] === "{")) {
      j += code[j] === "\\" ? 2 : 1;
    }
    return j;
  };

  while (i < code.length) {
    const c = code[i];
    const start = i;

    if (/\s/.test(c)) {
      i += 1;
    } else if (c === "/" && code[i + 1] === "/") {
      while (i < code.length && code[i] !== "\n") i += 1;
      yield token("comment", start, i);
    } else if (c === "/" && code[i + 1] === "*") {
      const end = code.indexOf("*/", i + 2);
      i = end < 0 ? code.length : end + 2;
      yield token("comment", start, i);
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < code.length && code[j] !== c && code[j] !== "\n") j += code[j] === "\\" ? 2 : 1;
      if (code[j] === c) {
        i = j + 1;
        yield token("string", start, i, code.slice(start + 1, j));
      } else {
        i += 1; // An apostrophe in JSX text.
      }
    } else if (c === "`") {
      i = templateText(i + 1);
      if (code[i] === "$") {
        templates.push(0);
        i += 2;
        previous = "{";
      } else {
        i += 1;
        yield token("string", start, i, code.slice(start + 1, i - 1));
      }
    } else if (c === "}" && templates.length && templates[templates.length - 1] === 0) {
      i = templateText(i + 1);
      if (code[i] === "$") {
        i += 2;
        previous = "{";
      } else {
        templates.pop();
        i += 1;
        previous = "string";
      }
    } else if (c === "/" && REGEX_BEFORE.has(previous) && !/(\+\+|--)\s*$/.test(code.slice(Math.max(0, i - 20), i))) {
      let inClass = false;
      i += 1;
      while (i < code.length && code[i] !== "\n" && (inClass || code[i] !== "/")) {
        if (code[i] === "\\") i += 1;
        else if (code[i] === "[") inClass = true;
        else if (code[i] === "]") inClass = false;
        i += 1;
      }
      i += 1;
      previous = "string";
    } else if (/[\p{ID_Start}$_#0-9]/u.test(c)) {
      while (i < code.length && /[\p{ID_Continue}$#\u200c\u200d]/u.test(code[i])) i += 1;
      yield token("word", start, Math.max(i, start + 1));
      i = Math.max(i, start + 1);
    } else {
      if (templates.length && c === "{") templates[templates.length - 1] += 1;
      if (templates.length && c === "}") templates[templates.length - 1] -= 1;
      i += 1;
      yield token("punct", start, i);
    }
  }
}
