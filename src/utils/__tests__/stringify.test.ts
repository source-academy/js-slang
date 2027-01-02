import { describe, expect, test } from 'vitest';
import { stringify } from '../stringify';

describe(stringify, () => {
  test('works with arrays with holes', () => {
    {
      const a = [];
      a[1] = [];
      expect(stringify(a)).toMatchInlineSnapshot(`"[undefined, []]"`);
    }

    {
      const a = [];
      a[2] = [];
      expect(stringify(a)).toMatchInlineSnapshot(`"[undefined, undefined, []]"`);
    }

    {
      const a = [];
      a[3] = [];
      expect(stringify(a)).toMatchInlineSnapshot(`"[undefined, undefined, undefined, []]"`);
    }
  });

  test('toReplString takes precedence over toString for objects', () => {
    const obj = {
      toReplString: () => 'str1',
    };
    expect(stringify(obj)).toEqual('str1');
  });

  test('toReplString takes precedence for arrays', () => {
    const a = [1, 2, 3];
    (a as any).toReplString = () => 'str1';

    expect(stringify(a)).toEqual('str1');
  });

  test('toReplString takes precedence over toString for functions', () => {
    function f() {}
    f.toReplString = () => 'str1';
    expect(stringify(f)).toEqual('str1');
  });

  test('writes objects without a prototype', () => {
    const object = Object.assign(Object.create(null), { a: 1 });
    expect(stringify(object)).toEqual('{"a": 1}');
    expect(stringify(Object.create(Object.create(null)))).toEqual('{}');
  });
});
