# Host bridge

How the compiler calls back into JavaScript. `js/index.js` is the host. Options and `env`
values that are not plain data (functions, class instances, symbols) need it. A Rust caller of
`transform_json` without a host gets an error when the code under compilation uses one.

## `callJs`

- `callJs(id, argsJson) -> resultJson` is the only callback Rust uses. `js/index.js` passes it
  to `Compiler.transform` and `callClosure`, and leaves it out when the options hold no
  functions and no host folds are needed.
- `id` indexes `fns`, the table `js/options.js` fills while it encodes the options.
  `0xffffffff` (`HOST_OP`) is a request on a host value instead: `["get", id, key]`,
  `["string", id]`, `["static", name, ...args]` (an `Object` static) or
  `["math", name, ...args]`.
- `argsJson` is a JSON array of bridge values. The reply is one bridge value,
  `{"__oxsStrings": value, "lone": bool, "mapped": bool}` when its strings needed surrogate
  mapping, or `{"__oxsErr": message}` when the call failed.
- A throw from the caller's code (an `env` function, a resolver, `debugFilePath`) stays in JS.
  Rust sees `__oxsErr`, and `js/index.js` rethrows the original value when the transform
  returns, as Babel does. Later callbacks in the same transform fail without running user code.

## Bridge JSON

Plain JSON, plus single-key objects for what JSON cannot hold:

| value | meaning |
|---|---|
| `{"__oxsFn": id}` | a JS function. `fns[id]` is `{fn, self}`, and `self` is `this` for the call |
| `{"__oxsRef": id, "t": "object" \| "symbol"}` | a value that is not plain data (class instance, `Map`, `Date`, proxy, getters, cycle) or a symbol. Rust reads it live through `HOST_OP` |
| `{"__oxsClosure": [evaluator, index]}` | an arrow function from the compiled file. Calling it in JS runs it on the compiler thread (`callClosure`), and only while the file compiles |
| `{"__oxs": "undefined" \| "NaN" \| "Infinity" \| "-Infinity" \| "-0"}` | numbers and `undefined` that JSON drops |

Lone surrogates cannot cross as JSON text. Each lone UTF-16 unit becomes the private-use
character U+10F800 + (unit - 0xD800), and the compiler maps it back (`stylex_utils::lone`).

## Code

- JS: `encodeValue`, `decodeValue` in `js/options.js`, and `makeCallJs` in `js/index.js`.
- Rust: `encode_args`, `decode_reply` in `crates/stylex_oxc/src/host.rs`, `to_bridge_json`,
  `from_bridge_json` in `value.rs`, and `call_js`, `host_op`, `call_closure` in `eval.rs`.
