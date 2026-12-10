# Known differences from the Babel plugin

Every place where oxs output is allowed to differ from `@stylexjs/babel-plugin` at the same checkout.
Anything not listed here is a bug. Add an entry with a repro when you make a difference on
purpose, and say why.

## Babel crashes

| case | Babel | oxs |
|---|---|---|
| `unstable_createThemeNested` with a key that an empty `unstable_defineVarsNested({})` group lacks (fuzz 1gkw8nw) | `TypeError: Cannot read properties of undefined (reading 'slice')` in `styleXCreateTheme` | throws the same message |

| `firstThatWorks("var(--a)", 10.25)`, a number after a variable (fuzz aslp10) | `TypeError: varName.startsWith is not a function` | `var(--a,10.25)`. Babel's reduce calls `startsWith` on the number. oxs does not copy the crash |

The fuzzer files Babel TypeErrors as `babel-crash` and does not count them against oxs, even
when oxs matches.

## Babel bugs

| case | Babel | oxs |
|---|---|---|
| a style key named after an `Object.prototype` method, `{toString: 4}` or `{...{hasOwnProperty: 4}}` (fuzz2 34a8bf71) | its lookups find the prototype function and emit a broken rule such as `.x6zr4hv[{[:}` | compiles the key as written (`to-string:4px`). oxs does not copy the broken rule |

oxs does copy one such quirk because it gives a clean error: a namespace or a condition object
with an own `constructor` key fails Babel's `isPlainObject` (`obj.constructor === Object`), so
it throws `A StyleX namespace must be an object.` or `A style value can only contain an array,
string or number.` oxs throws the same. fuzz2 counts programs with a prototype-named key that
differ as `babel-bug`, not against oxs.

## Host boundary

| case | Babel | oxs |
|---|---|---|
| an `env` object's `Object.prototype` methods, `stylex.env.inst.__defineGetter__('x', f)` (corpus2008 cf965c230463) | calls them on the caller's live object, which plants a getter on the options | plain `env` objects cross as data, so the call is `Unsupported expression: CallExpression`. Kept on purpose: reading every `env` object live would cost a host round trip per property read, and a getter planted this way also leaks into later files that share the options |
| an arrow function from the file that an `env` function keeps and calls after the transform returns | still evaluates its body | throws `A function from a StyleX file can only be called while the file compiles.` The syntax tree is gone by then |

## Formatting that the fuzzer and apps treat as the same

Through `js/index.js` the output is spliced text, not Babel-printed. Quoted vs unquoted keys,
comments, whitespace and generated `_temp` names can differ. `tools/fuzz/compare.cjs` compares a
canonical print (`format-only`). Through `js/babel.js` Babel prints the program, so these vanish.

## Syntax errors in cross-file imports

With `unstable_moduleResolution: {type: 'experimental_crossFileParsing'}`, an imported file that
does not parse throws Babel's `unknown: <message> (<line>:<column>)` and the frame of that file.

| case | Babel | oxs |
|---|---|---|
| `import { x } from './broken.stylex'` where the file is `export const x = ;` | the error has `loc` `{line: 1, column: 17}`, a position in the imported file | same message and frame, no `loc`. A `loc` would make the Babel adapter add a second frame from the importing file |
| the imported file is `export const x = 1 2;` | `unknown: Missing semicolon. (1:18)` | `unknown: Expected a semicolon or an implicit semicolon after a statement, but found none (1:18)`. Same location and frame. Only unexpected token, a missing expected token and an unterminated string use Babel's wording. Other syntax errors keep oxc's text |

## Syntax errors

oxs raises the early errors Babel's parser raises (redeclarations, `break` outside a loop,
`super()` outside a constructor, strict-mode rules and the rest) with Babel's message and
position, in every file and in cross-file imports (`crates/stylex_oxc/src/early.rs`,
`tests/early/run.cjs`). What still differs:

| case | Babel | oxs |
|---|---|---|
| `if (x) let y = 1;`, `a?.b = 1;`, `let = ;` | `Lexical declaration cannot appear in a single-statement context.`, `Support for the experimental syntax 'optionalChainingAssign' isn't currently enabled`, `Unexpected reserved word 'let'.` | throws oxc's parse error text. Generic parse errors use Babel's wording only for unexpected and missing tokens |
| a Flow file with runtime syntax (`match`, `component`, `hook`) that exports a name twice, repeats a regex flag, or uses `#x in o` | compiles (hermes-parser does not check these) | throws. Flow's or oxc's parser rejects the file before lowering |
| a `.tsx` file with JSX and a generic arrow without a comma, `const f = <T>(a: T) => a;` next to `<div />` | compiles (Babel tries an arrow before JSX) | throws. oxc reads `<T>` as JSX, as TypeScript does, which rejects the file too. A `.tsx` file without JSX parses as TypeScript and compiles |
| a file with no StyleX import, sx prop or atoms import that does not parse | throws | returns the file unchanged without parsing it. The bundler or Babel parses every module itself and reports the error |

## Harmless differences the fuzzers count apart

These do not change what a build produces in practice. `tools/fuzz2` and `tools/fuzz3` give
them their own buckets and do not count them against the compiler.

| case | Babel | this compiler | why it is harmless |
|---|---|---|---|
| an invalid option, `{test: 1}` or `{styleResolution: 'x'}` (bucket `warning-repeat`) | prints the option warning once per place that reads the option, often twice per file | prints each warning once per file | the same warnings, a different count. Nothing else changes |
| `'ü'.localeCompare('u')`, or any `localeCompare` on non-ASCII text (bucket `icu-collation`) | folds with ICU's collation for the host's locale | throws `localeCompare() of non-ASCII text or with locales is not supported` | the result depends on the ICU build and locale of the machine, so Babel's own output is not portable. ASCII text folds as ICU's root collation does |
| `Math.asin`, `Math.acos` and `Math.cosh` on rare inputs | the host Node's libm result | V8's fdlibm result (`ieee754.rs`) | the last digit can differ on a Node built with FMA contraction. It is machine-dependent in Babel too |

`normalize()` of non-ASCII text is not in this list. Unicode normalization does not depend on the
machine, so a throw there still counts.

## Not differences

- Source maps through `js/babel.js`. oxs's map becomes the generator's input map (core and
  direct-generator callers like Next.js), so Babel-printed maps point at the source.
- A block comment right before a replaced StyleX call. Babel prints it on its own line because
  the replacement has no location. `js/babel.js` drops the location of such a node too.
