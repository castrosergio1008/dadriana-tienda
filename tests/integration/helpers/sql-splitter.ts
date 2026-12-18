/**
 * Splits a SQL script into executable statements without breaking on:
 * - `;` inside single-quoted literals (`'a;b'`);
 * - dollar-quoted bodies (`$$ ... $$`, `$tag$ ... $tag$`), which carry the
 *   `DO $$ ... $$` and `CREATE FUNCTION ... $$` blocks used by the catalog
 *   migrations (M1/M3/M4/M6);
 * - single-quoted literals *inside* dollar-quoted bodies, so a `$$` inside a
 *   string (`RAISE NOTICE 'cuesta $$'`) never closes the block early and a `;`
 *   inside one does not split it;
 * - `--` line comments and `/* ... *\/` block comments (nesting included).
 *
 * Comments are dropped from the returned statements.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let state: 'normal' | 'string' | 'dollar' | 'dollar-string' = 'normal';
  let dollarTag = '';
  let index = 0;

  while (index < sql.length) {
    const char = sql[index];

    if (state === 'normal') {
      if (char === '$') {
        const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(index));
        if (tag) {
          dollarTag = tag[0];
          current += dollarTag;
          index += dollarTag.length;
          state = 'dollar';
          continue;
        }
        current += char;
        index += 1;
        continue;
      }
      if (char === "'") {
        current += char;
        index += 1;
        state = 'string';
        continue;
      }
      if (char === '-' && sql[index + 1] === '-') {
        const newline = sql.indexOf('\n', index + 2);
        if (newline === -1) break;
        index = newline + 1;
        continue;
      }
      if (char === '/' && sql[index + 1] === '*') {
        let depth = 1;
        let cursor = index + 2;
        while (cursor < sql.length && depth > 0) {
          if (sql[cursor] === '/' && sql[cursor + 1] === '*') {
            depth += 1;
            cursor += 2;
          } else if (sql[cursor] === '*' && sql[cursor + 1] === '/') {
            depth -= 1;
            cursor += 2;
          } else {
            cursor += 1;
          }
        }
        index = cursor;
        continue;
      }
      if (char === ';') {
        const statement = current.trim();
        if (statement.length > 0) statements.push(statement);
        current = '';
        index += 1;
        continue;
      }
      current += char;
      index += 1;
      continue;
    }

    if (state === 'string') {
      current += char;
      if (char === "'") {
        // `''` is an escaped quote; a lone `'` closes the literal.
        if (sql[index + 1] === "'") {
          current += sql[index + 1];
          index += 2;
          continue;
        }
        state = 'normal';
      }
      index += 1;
      continue;
    }

    if (state === 'dollar-string') {
      current += char;
      if (char === "'") {
        // `''` is an escaped quote; a lone `'` closes the literal. A `$$`
        // inside the literal must not close the surrounding dollar-quote.
        if (sql[index + 1] === "'") {
          current += sql[index + 1];
          index += 2;
          continue;
        }
        state = 'dollar';
      }
      index += 1;
      continue;
    }

    // Dollar-quoted body: a single-quoted literal opens an inner string, and
    // only the matching closing tag ends the body.
    if (char === "'") {
      current += char;
      index += 1;
      state = 'dollar-string';
      continue;
    }
    if (sql.startsWith(dollarTag, index)) {
      current += dollarTag;
      index += dollarTag.length;
      state = 'normal';
      dollarTag = '';
      continue;
    }
    current += char;
    index += 1;
  }

  const trailing = current.trim();
  if (trailing.length > 0) statements.push(trailing);
  return statements;
}
