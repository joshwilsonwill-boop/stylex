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
| `@babel/plugin-transform-modules-commonjs` listed before StyleX in the same pass (fuzz3 `commonjs-before-stylex`) | its Program exit rewrites the imports before StyleX's runs: an exported `create()` declaration is dropped while `exports.S` stays `void 0` (the export is lost), and props()/attrs() on a default or named import stay runtime calls (`_styles.default.attrs()`) | compiles as with StyleX first: the declaration stays exported and the calls fold |
| an integer-like style property, `{ boxShadow: 255, [s]: ' ' }` where `s` is `'1000255256'` (fuzz2 60ea58d1) | puts integer-like keys first and emits a broken rule such as `.x165mman{2000510512: }` in place of the real property (a string-literal key crashes it) | compiles the properties as written. fuzz2 counts these as `babel-bug` |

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
| babel-plugin-react-compiler in the same Babel pass | folds props() at Program exit, after the compiler moved arguments into memoized temporaries, so some calls stay as runtime `stylex.props(t7)` and the memo cache is sized around them | folds the calls it can resolve in the source; the compiler then memoizes the folded objects (the same classes at runtime, a different cache size) |
| a plugin in the same Babel pass that walks the whole file at its Program enter, such as babel-plugin-istanbul, with a create() in the file | meets the create() call before StyleX compiles it, so coverage counts that statement | js/babel.js compiles at Program enter, so the plugin meets the compiled object, which has no source location as Babel's replacement nodes have none. Positions elsewhere are the file's |

## Other plugins in the same pass

| case | Babel | oxs |
|---|---|---|
| a preset that rewrites StyleX arguments before Babel's StyleX visitor reaches them (next/babel or @react-native/babel-preset turning a template literal in `defineVars({...})` into string concatenation) | `Only static values are allowed inside of a defineVars() call.` | compiles the file at StyleX's Program enter, before the preset's visitors run, as without the preset |
| babel-plugin-istanbul in the same pass (coverage runs), `export const tokens = stylex.defineVars({...})` | istanbul instruments the whole program at its Program enter, before StyleX's visitors meet the calls, so the declaration's value sits in a counter sequence and StyleX throws `defineVars() calls must be bound to a bare variable.` (create() values gain counters too) | js/babel.js compiles every StyleX call at StyleX's Program enter, before istanbul runs, so the file compiles as it does without coverage. Kept: copying it would make coverage runs fail where builds pass. fuzz3 counts these under `istanbul-instruments-first` |

## Formatting that the fuzzer and apps treat as the same

Through `js/index.js` the output is spliced text, not Babel-printed. Quoted vs unquoted keys,
comments, whitespace and generated `_temp` names can differ. `tools/fuzz/compare.cjs` compares a
canonical print (`format-only`). Through `js/babel.js` Babel prints the program, so these vanish.

## Syntax errors in cross-file imports

With `unstable_moduleResolution: {type: 'experimental_crossFileParsing'}`, an imported file that
does not parse throws Babel's `unknown: <message> (<line>:<column>)` and the frame of that file.

| case | Babel | oxs |
|---|---|---|
| the imported file has a syntax error the importing file would also word differently (below), such as `a?.b = 1;` | `unknown: Support for the experimental syntax 'optionalChainingAssign' isn't currently enabled (1:1):` | oxc's text and location, with that file's frame. Other syntax errors use Babel's wording |
| the imported file has Flow, TypeScript or JSX syntax, `export const tokens: T = stylex.defineVars(...)` | `parseSync(code, {babelrc: true})` reads the Babel config on disk. With none, the syntax fails to parse and Babel throws `unknown: Missing initializer in const declaration. (2:19)` with that file's frame. With a config that parses it, Babel throws `There was error when attempting to parse the imported file.` | parses the file as it parses any file and throws the second message, as Babel does with a config that parses it. oxs cannot read Babel config files, and a project that imports typed theme files has such a config |

## Syntax errors

oxs raises the early errors Babel's parser raises (redeclarations, `break` outside a loop,
`super()` outside a constructor, strict-mode rules and the rest) with Babel's message and
position, in every file and in cross-file imports (`crates/stylex_oxc/src/early.rs`,
`tests/early/run.cjs`). What still differs:

| case | Babel | oxs |
|---|---|---|
| `a?.b = 1;` | `Support for the experimental syntax 'optionalChainingAssign' isn't currently enabled`, with Babel's config hint after the frame | throws oxc's parse error text. Parse errors use Babel's wording for unexpected and missing tokens, a missing semicolon, unterminated strings and templates, `let` in a single-statement context or as an identifier, a class without a name, and malformed numbers (radix digits, separators, exponents, BigInt suffixes) |
| a Flow file with runtime syntax (`match`, `component`, `hook`) that exports a name twice, repeats a regex flag, or uses `#x in o` | compiles (hermes-parser does not check these) | throws. Flow's or oxc's parser rejects the file before lowering |
| a `.tsx` file with JSX and a generic arrow without a comma, `const f = <T>(a: T) => a;` next to `<div />` | compiles (Babel tries an arrow before JSX) | throws. oxc reads `<T>` as JSX, as TypeScript does, which rejects the file too. A `.tsx` file without JSX parses as TypeScript and compiles |
| a file with no StyleX import, sx prop or atoms import that does not parse | throws | returns the file unchanged without parsing it. The bundler or Babel parses every module itself and reports the error |

## Harmless differences the fuzzers count apart

These do not change what a build produces in practice. `tools/fuzz2` and `tools/fuzz3` give
them their own buckets and do not count them against the compiler.

| case | Babel | this compiler | why it is harmless |
|---|---|---|---|
| an invalid option, `{test: 1}` or `{styleResolution: 'x'}` (bucket `warning-repeat`) | prints the option warning once per place that reads the option, often twice per file | prints each warning once per file | the same warnings, a different count. Nothing else changes |

## Not differences

- Source maps through `js/babel.js`. oxs's map becomes the generator's input map (core and
  direct-generator callers like Next.js), so Babel-printed maps point at the source.
- A block comment right before a replaced StyleX call. Babel prints it on its own line because
  the replacement has no location. `js/babel.js` drops the location of such a node too.
