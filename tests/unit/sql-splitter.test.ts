import { describe, expect, it } from 'vitest';

import { splitSqlStatements } from '../integration/helpers/sql-splitter';

describe('splitSqlStatements', () => {
  it('keeps a DO $$ block with semicolons and quotes intact', () => {
    const sql = "DO $$ BEGIN RAISE NOTICE 'a; b $$ c'; END $$;";
    expect(splitSqlStatements(sql)).toEqual([
      "DO $$ BEGIN RAISE NOTICE 'a; b $$ c'; END $$",
    ]);
  });

  it('keeps dollar-quoted bodies together with $tag$ delimiters', () => {
    const sql = "CREATE FUNCTION f() RETURNS void AS $tag$ BEGIN -- ;\n RAISE NOTICE 'x'; END $tag$ LANGUAGE plpgsql;";
    expect(splitSqlStatements(sql)).toEqual([
      "CREATE FUNCTION f() RETURNS void AS $tag$ BEGIN -- ;\n RAISE NOTICE 'x'; END $tag$ LANGUAGE plpgsql",
    ]);
  });

  it('does not split on semicolons inside single-quoted literals', () => {
    const sql = "SELECT 'a;b'; SELECT 1;";
    expect(splitSqlStatements(sql)).toEqual(["SELECT 'a;b'", 'SELECT 1']);
  });

  it('handles escaped quotes and $$ inside dollar-quoted strings', () => {
    const sql = "DO $$ BEGIN RAISE NOTICE 'it''s $$'; RAISE NOTICE 'x;y'; END $$;";
    expect(splitSqlStatements(sql)).toEqual([
      "DO $$ BEGIN RAISE NOTICE 'it''s $$'; RAISE NOTICE 'x;y'; END $$",
    ]);
  });

  it('drops line and nested block comments', () => {
    const sql = [
      '-- leading comment',
      '/* outer /* inner ; */ still outer */',
      'SELECT 1; -- trailing',
      'SELECT 2;',
    ].join('\n');
    expect(splitSqlStatements(sql)).toEqual(['SELECT 1', 'SELECT 2']);
  });
});
