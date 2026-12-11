use serde_json::{Value, json};

// Fixes found by corpus2008 and fuzz2. Expected values are Babel's output for the
// same input.

fn compile(code: &str, options: Value) -> Value {
  stylex_oxc::transform_json(code, &options).expect("compiles")
}

fn code_of(out: &Value) -> &str {
  out["code"].as_str().unwrap()
}

// fuzz2 33cb3c8d. Babel's readRequires binds each `key: name` of a destructured require.
#[test]
fn destructured_require_binds_named_apis() {
  let code = "const { create, props: p, firstThatWorks: f = 1 } = require('@stylexjs/stylex');\nexport const s = create({a: {color: 'red'}});\nexport const q = p(s.a);\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let rules = out["metadata"]["stylex"].as_array().unwrap();
  assert_eq!(rules.len(), 1);
  assert_eq!(rules[0][0], "x1e2nbdu");
  assert!(
    code_of(&out).contains("className: \"x1e2nbdu\""),
    "{}",
    code_of(&out)
  );
}

// A named import source's `from` counts for require too, and a require with two arguments
// does not.
#[test]
fn require_of_a_named_source_and_extra_arguments() {
  let code = "const { create } = require('rsd');\nexport const s = create({a: {color: 'red'}});\n";
  let out = compile(
    code,
    json!({"filename": "/app/a.js", "importSources": [{"from": "rsd", "as": "css"}]}),
  );
  assert_eq!(out["metadata"]["stylex"].as_array().unwrap().len(), 1);
  let code = "const { create } = require('@stylexjs/stylex', 1);\nexport const s = create({a: {color: 'red'}});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  assert_eq!(out["metadata"]["stylex"].as_array().unwrap().len(), 0);
}

// fuzz2 b02899cd, corpus2008 6022b049b2da. Flow types are blanked before oxc parses the file;
// a dynamic style function keeps its parameters as written, annotations and comments included.
#[test]
fn flow_dynamic_style_parameters_keep_their_annotations() {
  let code = "// @flow\nimport * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: (v: number, w /* c, d */: ?{a: string, b: (x: number) => void}) => ({width: v, color: w}), b: (x: Array<string>, y: 'a,b') => ({width: 1})});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let text = code_of(&out);
  assert!(
    text.contains("a: (v: number, w /* c, d */: ?{a: string, b: (x: number) => void}) => ["),
    "{text}"
  );
  assert!(
    text.contains("b: (x: Array<string>, y: 'a,b') => ["),
    "{text}"
  );
}

// corpus2008 cf0b1c426f33. Coverage instrumentation wraps the call in a sequence; Babel
// evaluates a sequence to its last expression, so props() still folds.
#[test]
fn create_inside_a_sequence_still_folds_props() {
  let code = "import * as stylex from '@stylexjs/stylex';\nconst styles = (c(), stylex.create({root: {color: 'red'}}));\nexport function f() { return stylex.props(styles.root); }\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let text = code_of(&out);
  assert!(text.contains("const styles = (c(), {"), "{text}");
  assert!(text.contains("className: \"x1e2nbdu\""), "{text}");
}

// corpus2008 677503fc2f41. Babel's `value[key] = v` makes `__proto__` the prototype, so it is
// never a namespace, static or dynamic.
#[test]
fn proto_key_is_not_a_namespace() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({__proto__: {color: 'red'}, root: {color: 'blue'}, ['__proto__']: (v) => ({width: v})});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let rules = out["metadata"]["stylex"].as_array().unwrap();
  assert_eq!(rules.len(), 1, "{rules:?}");
  assert_eq!(rules[0][0], "xju2f9n");
  assert!(!code_of(&out).contains("__proto__"), "{}", code_of(&out));
}

// corpus2008 1d561f21539e. Babel calls Node's ES2023 array copies.
#[test]
fn es2023_array_copies_fold() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({root: {width: [1, 2].toSpliced(1, 1, 3)[1], height: [1, 2, 3].with(-1, 9)[2], margin: [1, 2, 3].toSpliced(1).length, padding: [5, 6].toSpliced().length}});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let ltr: Vec<&str> = out["metadata"]["stylex"]
    .as_array()
    .unwrap()
    .iter()
    .map(|r| r[1]["ltr"].as_str().unwrap())
    .collect();
  assert_eq!(
    ltr,
    [
      ".x1g8rjiy{width:3px}",
      ".xegnrdp{height:9px}",
      ".x1qyo9ns{margin:1px}",
      ".x1i3ajwb{padding:2px}"
    ]
  );
}

// corpus2008 babel_facade_current. Babel's visitor message and frame.
#[test]
fn default_marker_with_arguments_throws() {
  let code =
    "import * as stylex from '@stylexjs/stylex';\nexport const m = stylex.defaultMarker(1);\n";
  let err = stylex_oxc::transform_json(code, &json!({"filename": "/app/a.js"})).unwrap_err();
  assert!(
    format!("{err:?}").contains("defaultMarker() should have 0 arguments."),
    "{err:?}"
  );
}

// fuzz2 39f537d6. Babel's isPlainObject is `obj.constructor === Object`.
#[test]
fn an_own_constructor_key_fails_like_babel() {
  let err = |code: &str| {
    let e = stylex_oxc::transform_json(code, &json!({"filename": "/app/a.js"})).unwrap_err();
    format!("{e:?}")
  };
  let head = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create(";
  assert!(
    err(&format!("{head}{{a: {{constructor: 1, color: 'red'}}}});"))
      .contains("A StyleX namespace must be an object.")
  );
  assert!(
    err(&format!(
      "{head}{{a: {{color: {{default: 'red', constructor: 'x'}}}}}});"
    ))
    .contains("A style value can only contain an array, string or number.")
  );
}

// fuzz2 d5da2afc. An imported nested group is Babel's proxy: only its hash is known, and an
// empty override compiles to the theme class.
#[test]
fn create_theme_nested_on_an_imported_group_with_no_overrides() {
  let dir = std::env::temp_dir().join(format!("oxs-accuracy-ctn-{}", std::process::id()));
  std::fs::create_dir_all(&dir).unwrap();
  std::fs::write(dir.join("package.json"), "{\"name\":\"ctn\"}").unwrap();
  std::fs::write(
    dir.join("tokens.stylex.js"),
    "import * as stylex from '@stylexjs/stylex';\nexport const tokens = stylex.unstable_defineVarsNested({ button: { text2: 'red' } });\n",
  )
  .unwrap();
  let code = "import * as stylex from '@stylexjs/stylex';\nimport { tokens } from './tokens.stylex';\nexport const t = stylex.unstable_createThemeNested(tokens, { button: {} });\n";
  let out = compile(
    code,
    json!({"filename": dir.join("a.js").to_str().unwrap(), "unstable_moduleResolution": {"type": "commonJS", "rootDir": dir.to_str().unwrap()}}),
  );
  assert!(
    code_of(&out).contains("x15uyjwl: \"xph554m x15uyjwl\""),
    "{}",
    code_of(&out)
  );
  let _ = std::fs::remove_dir_all(&dir);
}

// fuzz2 fed88bdc. A dynamic style's keys enumerate like a JS object: integer keys first.
#[test]
fn dynamic_style_integer_keys_come_first() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: (v) => ({float: 'left', ['5']: v})});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let first = out["metadata"]["stylex"][0][1]["ltr"]
    .as_str()
    .unwrap()
    .to_string();
  assert!(first.contains("{5:var(--x-5)}"), "{first}");
}

// corpus2008 6ed2783ff1a8. Babel cannot resolve a TypeCastExpression argument, so it keeps the
// props() call and the styles it reads.
#[test]
fn props_with_a_flow_cast_argument_is_kept() {
  let code = "// @flow\nimport * as stylex from '@stylexjs/stylex';\nconst s = stylex.create({root: {color: 'red'}});\nexport const c = stylex.props((s.root: any));\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let text = code_of(&out);
  assert!(text.contains("stylex.props((s.root: any))"), "{text}");
  assert!(text.contains("kMwMTN: \"x1e2nbdu\""), "{text}");
}

// corpus2008 1430dc659490. The sx prop uses a StyleX namespace only where it is the binding in
// scope; under a shadowing parameter Babel adds `import * as _stylex`.
#[test]
fn sx_prop_runtime_binding_respects_shadowing() {
  let opts = json!({"filename": "/app/a.js", "sxPropName": "sx"});
  let out = compile(
    "import * as stylex from '@stylexjs/stylex';\nexport function render(stylex) { return <div sx={external} />; }\n",
    opts.clone(),
  );
  let text = code_of(&out);
  assert!(text.contains("import * as _stylex from"), "{text}");
  assert!(text.contains("_stylex.props(external)"), "{text}");
  let out = compile(
    "const stylex = require('@stylexjs/stylex');\nmodule.exports = (s) => <div sx={s} />;\n",
    opts,
  );
  let text = code_of(&out);
  assert!(!text.contains("_stylex"), "{text}");
}

// corpus2008 0eaf1a13993b, 6b3a881848b5. The injection import and variable get Babel's
// generated names: they skip names the file declares, and the variable is named after `as`.
#[test]
fn injection_names_avoid_collisions_and_follow_as() {
  let head = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: {color: 'red'}});\n";
  let out = compile(
    &format!("const _inject = 1, _inject2 = 2;\n{head}"),
    json!({"filename": "/app/a.js", "runtimeInjection": true}),
  );
  let text = code_of(&out);
  assert!(
    text.contains(
      "import _inject3 from \"@stylexjs/stylex/lib/stylex-inject\";\nvar _inject4 = _inject3;"
    ),
    "{text}"
  );
  assert!(text.contains("_inject4({"), "{text}");
  let out = compile(
    head,
    json!({"filename": "/app/a.js", "runtimeInjection": {"from": "custom", "as": "inj"}}),
  );
  let text = code_of(&out);
  assert!(
    text.contains("import { inj as _inject } from \"custom\";\nvar _inj = _inject;"),
    "{text}"
  );
}

// fuzz2 c05bab30. A dynamic style body that cannot be evaluated loses its reason in Babel.
#[test]
fn dynamic_body_failure_reports_the_generic_message() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: (v) => ({...o2, color: 'red'})});\n";
  let e = stylex_oxc::transform_json(code, &json!({"filename": "/app/a.js"})).unwrap_err();
  assert!(
    format!("{e:?}").contains("Only static values are allowed inside of a create() call."),
    "{e:?}"
  );
}

// corpus2008 89102588f730. A source the file may spell with escapes cannot rule the file out.
#[test]
fn import_source_with_a_control_character_is_found() {
  let code = "import * as css from '@acme/\\bcss';\nexport const rules = css.create({root: {color: 'red'}});\n";
  let out = compile(
    code,
    json!({"filename": "/app/a.js", "importSources": ["@acme/\u{8}css"]}),
  );
  assert_eq!(
    out["metadata"]["stylex"].as_array().unwrap().len(),
    1,
    "{}",
    code_of(&out)
  );
}

// corpus2008 04b2934b75ac. defineConsts keys whose ids collide keep the first slot and the last
// value, like Babel's `injectableStyles[constKey] = ...`.
#[test]
fn define_consts_colliding_ids_keep_the_last_value() {
  let code = "import * as stylex from \"@stylexjs/stylex\"; export const output = stylex.defineConsts({\"aĀ\":1,\"aȀ\":2});";
  let out = compile(
    code,
    json!({"filename": "/app/tokens.stylex.js", "unstable_moduleResolution": {"type": "haste"}}),
  );
  let rules = out["metadata"]["stylex"].as_array().unwrap();
  assert_eq!(rules.len(), 1, "{rules:?}");
  assert_eq!(rules[0][1]["constVal"].as_f64(), Some(2.0));
}

// fuzz2 9348365e (1,110 of 20k programs). Babel calls a replacement function with (match,
// offset in UTF-16 units, string).
#[test]
fn replace_with_a_function_folds() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: {content: 'abcab'.replace('b', (m) => m.toUpperCase())}, b: {content: '😀a'.replaceAll('a', (m, i) => String(i))}, c: {content: 'ab'.replaceAll('', (m, i) => '-' + i)}});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let ltr: Vec<&str> = out["metadata"]["stylex"]
    .as_array()
    .unwrap()
    .iter()
    .map(|r| r[1]["ltr"].as_str().unwrap())
    .collect();
  assert!(ltr[0].contains("content:\"aBcab\""), "{ltr:?}");
  assert!(ltr[1].contains("content:\"😀2\""), "{ltr:?}");
  assert!(ltr[2].contains("content:\"-0a-1b-2\""), "{ltr:?}");
}

// fuzz2 bi1. Built-ins Babel calls on Node: V8's Math.hypot (scaled, Kahan-summed), the Annex B
// trimLeft/trimRight, and normalize() on ASCII text.
#[test]
fn hypot_trim_aliases_and_ascii_normalize_match_node() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: {content: String(Math.hypot(1000, 16))}, b: {content: String(Math.hypot(1e200, 1e200))}, c: {content: ' x'.trimLeft() + 'y '.trimRight() + 'z'.normalize('NFD')}});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let ltr: Vec<&str> = out["metadata"]["stylex"]
    .as_array()
    .unwrap()
    .iter()
    .map(|r| r[1]["ltr"].as_str().unwrap())
    .collect();
  assert!(ltr[0].contains("content:\"1000.1279918090485\""), "{ltr:?}");
  assert!(
    ltr[1].contains("content:\"1.414213562373095e+200\""),
    "{ltr:?}"
  );
  assert!(ltr[2].contains("content:\"xyz\""), "{ltr:?}");
}

// fuzz2 sy1. Babel evaluates through `as` and `satisfies` (not `!` or `<T>`), so props() folds;
// it does not see the variable, so dev class names leave it out and every style stays.
#[test]
fn create_under_as_const_still_folds_props() {
  let code = "import * as stylex from '@stylexjs/stylex';\nconst styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}}) as const;\nexport const p = stylex.props(styles.a);\n";
  let out = compile(code, json!({"filename": "/app/Button.tsx", "dev": true}));
  let text = code_of(&out);
  assert!(text.contains("Button__a x1e2nbdu"), "{text}");
  assert!(text.contains("xju2f9n"), "{text}");
  let bang = code.replace(" as const", "!");
  let out = compile(&bang, json!({"filename": "/app/Button.tsx"}));
  assert!(
    code_of(&out).contains("stylex.props(styles.a)"),
    "{}",
    code_of(&out)
  );
}

// fuzz2 38893b59, 33cb3c8d. Evaluating a compiled dynamic style (inside a props() branch) runs
// Babel's evaluator over the compiled arrow: it throws on a hoisted `_temp` or the unit wrapper.
// Babel also keeps resolving the arguments after a bail, so a later throw still surfaces.
#[test]
fn evaluated_dynamic_style_calls_throw_like_babel() {
  let err = |args: &str| {
    let code = format!(
      "import * as stylex from '@stylexjs/stylex';\nconst styles = stylex.create({{a: {{color: 'red'}}, d: (v) => ({{width: v}}), e: (v) => ({{color: v, height: 4}})}});\nexport function C(props) {{ return stylex.props({args}); }}\n"
    );
    format!(
      "{:?}",
      stylex_oxc::transform_json(&code, &json!({"filename": "/app/a.js"})).unwrap_err()
    )
  };
  assert!(
    err("props.on ? [styles.a, styles.d(1)] : null")
      .contains("Unsupported expression: CallExpression")
  );
  assert!(
    err("props.on ? [styles.a, styles.e(1)] : null")
      .contains("Referenced constant is not defined.")
  );
  assert!(
    err("missing.x, props.on ? [styles.e(1)] : null")
      .contains("Referenced constant is not defined.")
  );
}

// fuzz2 sc1. A create under `as const` is not in Babel's styleMap: props() evaluates, which
// respects a shadowing parameter, and a dynamic namespace reads as a function (no fold).
#[test]
fn wrapped_create_respects_shadowing_and_dynamic_namespaces() {
  let head = "import * as stylex from '@stylexjs/stylex';\nconst s = stylex.create({a: {color: 'red'}, d: (v) => ({width: v})}) as const;\n";
  let out = compile(
    &format!("{head}export function f(s) {{ return stylex.props(s.a); }}\n"),
    json!({"filename": "/app/a.tsx"}),
  );
  assert!(
    code_of(&out).contains("return stylex.props(s.a);"),
    "{}",
    code_of(&out)
  );
  let out = compile(
    &format!("{head}export const p = stylex.props(s.a, s.d);\n"),
    json!({"filename": "/app/a.tsx"}),
  );
  assert!(
    code_of(&out).contains("stylex.props(s.a, s.d)"),
    "{}",
    code_of(&out)
  );
}

// fuzz2 big-1 c3390743, f08e0301. A create under a Flow cast is not in Babel's styleMap either:
// a shadowing binding wins.
#[test]
fn flow_cast_create_respects_shadowing() {
  let code = "// @flow\nimport * as stylex from '@stylexjs/stylex';\nconst styles = (stylex.create({a: {color: 'red'}}): any);\nexport const g = (styles = {}) => stylex.props(styles.a);\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  assert!(
    code_of(&out).contains("stylex.props(styles.a)"),
    "{}",
    code_of(&out)
  );
}

// fuzz2 big-1 34a8bf71. Number.prototype.toString(radix) prints V8's digits for fractions.
#[test]
fn radix_strings_match_v8() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: {content: (123456789012 ** -1).toString(36) + ' ' + (0.1 * 1).toString(3) + ' ' + (1e21 * 1).toString(7)}});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let ltr = out["metadata"]["stylex"][0][1]["ltr"]
    .as_str()
    .unwrap()
    .to_string();
  assert!(
    ltr.contains(
      "0.0000000mumvt6oz8r 0.0022002200220022002200220022002201 5135235413265003022600000"
    ),
    "{ltr}"
  );
}

// toPrecision rounds the exact value with ties to the larger digits, carrying into the exponent.
#[test]
fn to_precision_ties_round_up() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: {content: (22.3125 * 1).toPrecision(5) + ' ' + (999.99 * 1).toPrecision(3) + ' ' + (9.5 * 1).toPrecision(1)}});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let ltr = out["metadata"]["stylex"][0][1]["ltr"]
    .as_str()
    .unwrap()
    .to_string();
  assert!(ltr.contains("22.313 1.00e+3 1e+1"), "{ltr}");
}

// Under legacy-expand-shorthands a blank shorthand splits to nothing, so Babel's longhands
// are `undefined`: each is still a rule, hashed as `undefined`, printed with no value.
#[test]
fn legacy_blank_shorthand_expands_to_empty_longhands() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: {margin: '', color: 'red'}, b: {borderWidth: ' '}, c: {padding: ','}});\n";
  let out = compile(
    code,
    json!({"filename": "/app/a.js", "styleResolution": "legacy-expand-shorthands"}),
  );
  let rules = out["metadata"]["stylex"].as_array().unwrap();
  assert_eq!(rules[0][0], "xb5anph");
  assert_eq!(rules[0][1]["ltr"], ".xb5anph{margin-top:}");
  assert_eq!(rules.len(), 13, "{rules:?}");
}

// defineVars function values that a call returned (closures over the call's parameters)
// are called, `stylex.types` calls included, and `tokens.__IS_PROXY` is Babel's proxy flag.
#[test]
fn define_vars_closure_values_from_a_call() {
  let opts =
    json!({"filename": "/app/tokens.stylex.js", "unstable_moduleResolution": {"type": "haste"}});
  let code = "import * as stylex from '@stylexjs/stylex';\nconst make = (color) => ({base: 'blue', accent: () => color, typed: () => stylex.types.color(color)});\nexport const tokens = stylex.defineVars(make('red'));\n";
  let out = compile(code, opts.clone());
  let css = out["metadata"]["stylex"].to_string();
  assert!(css.contains(":red;"), "{css}");
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const tokens = stylex.defineVars({base: 'blue', accent: () => tokens.__IS_PROXY ? 'red' : 'blue'});\n";
  let out = compile(code, opts);
  assert!(out["metadata"]["stylex"].to_string().contains(":red;"));
}

// Babel's helper-module-imports adds the injection import to the file's first value import
// of that module (not a namespace import); the inject variable follows the import stylex's loop
// stops at.
#[test]
fn inject_import_merges_into_an_existing_import() {
  let opts = json!({"filename": "/app/a.js", "runtimeInjection": true});
  let body = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: {color: 'red'}});\n";
  let out = compile(
    &format!("import inject from '@stylexjs/stylex/lib/stylex-inject';\n{body}"),
    opts.clone(),
  );
  let text = code_of(&out);
  assert!(text.starts_with("import inject, { default as _inject } from '@stylexjs/stylex/lib/stylex-inject';\nimport * as stylex from '@stylexjs/stylex';\nvar _inject2 = _inject;"), "{text}");
  let out = compile(
    &format!("import {{ x }} from '@stylexjs/stylex/lib/stylex-inject';\n{body}"),
    opts,
  );
  let text = code_of(&out);
  assert!(
    text.starts_with(
      "import _inject, { x } from '@stylexjs/stylex/lib/stylex-inject';\nvar _inject2 = _inject;"
    ),
    "{text}"
  );
}

// fuzz2 cycle 0233Z. An empty legacy shadow flip (`text-shadow: ','`) gives no RTL rule, as
// Babel's `rtlVal ? [key, rtlVal] : null`.
#[test]
fn empty_shadow_flip_has_no_rtl() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: {textShadow: ','}});\n";
  let out = compile(
    code,
    json!({"filename": "/app/a.js", "enableLegacyValueFlipping": true}),
  );
  assert!(
    out["metadata"]["stylex"][0][1]["rtl"].is_null(),
    "{}",
    out["metadata"]
  );
}

// corpus2008 f12c353ea919. `===`, `==` and `!=` on two objects or arrays compare identity.
#[test]
fn object_equality_is_identity() {
  let code = "import * as stylex from '@stylexjs/stylex';\nconst a = [1];\nexport const s = stylex.create({x: {width: [2].map((v, i, arr) => arr === arr ? 1 : 2)[0], height: [1] == [1] ? 1 : 2, margin: a === a ? 1 : 2}});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let css = out["metadata"]["stylex"].to_string();
  assert!(
    css.contains("width:1px") && css.contains("height:2px") && css.contains("margin:1px"),
    "{css}"
  );
}

// fuzz2 big-3 088dd0fa. A property key like `var(--x)ü` (not a var reference) must not slice
// inside a multi-byte character.
#[test]
fn var_like_key_with_a_trailing_non_ascii_character() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({root: {['var(--x)ü']: '1'}});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  assert!(out["metadata"]["stylex"].as_array().is_some());
}

// localeCompare on ASCII follows ICU's root collation; NFC of Latin-1 text is the
// text itself.
#[test]
fn ascii_locale_compare_and_latin1_nfc() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({a: {content: String('a'.localeCompare('B')) + String('ab'.localeCompare('Ab')) + String('_'.localeCompare('-')) + 'é'.normalize()}});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let ltr = out["metadata"]["stylex"][0][1]["ltr"]
    .as_str()
    .unwrap()
    .to_string();
  assert!(ltr.contains("content:\"-1-1-1é\""), "{ltr}");
}

// fuzz2 big-3 b139feb8. A repeated dynamic key keeps one inline variable: its first slot, the
// last expression (Babel's `inlineStyles[varName] = ...`).
#[test]
fn repeated_dynamic_key_has_one_inline_variable() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({b: (v, w) => ({ ['--a']: v, ['--a']: w })});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let text = code_of(&out);
  assert_eq!(text.matches("\"--x---a\"").count(), 1, "{text}");
  assert!(
    text.contains("\"--x---a\": (w) != null ? (w) : undefined"),
    "{text}"
  );
}

// In dev, an integer-like property key enumerates before the dev class name, as in
// Babel's object.
#[test]
fn dev_class_name_follows_integer_keys() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const styles = stylex.create({a: {['0']: 'x', color: 'red'}});\n";
  let out = compile(
    code,
    json!({"filename": "/app/Button.js", "dev": true, "enableMinifiedKeys": false}),
  );
  let text = code_of(&out);
  let zero = text.find("\"0\":").unwrap();
  let dev = text.find("Button__styles.a").unwrap();
  assert!(zero < dev, "{text}");
}

// props()/attrs() with inline style objects: Babel's compile-time merge (styleq) keeps objects
// without `$$css` as the inline style; oxs used their values as class names. A props() branch
// that calls a compiled dynamic style runs the arrow and merges its inline variables too.
#[test]
fn inline_style_objects_in_props() {
  let head = "import * as stylex from '@stylexjs/stylex';\nconst s = stylex.create({a: {color: 'red'}, f: (v) => ({color: v})});\n";
  let out = compile(
    &format!(
      "{head}export const p = stylex.props(s.a, {{opacity: 1}});\nexport const q = stylex.attrs({{fontSize: 12, '--x': 'y'}});\n"
    ),
    json!({"filename": "/app/a.js"}),
  );
  let text = code_of(&out);
  assert!(
    text.contains("style: {") && text.contains("opacity: 1"),
    "{text}"
  );
  assert!(text.contains("\"font-size:12;--x:y\""), "{text}");
  let out = compile(
    &format!(
      "{head}export function C(props) {{ return stylex.props(props.on ? [s.a, s.f('red')] : null); }}\n"
    ),
    json!({"filename": "/app/a.js"}),
  );
  let text = code_of(&out);
  assert!(text.contains("\"--x-color\": \"red\""), "{text}");
}

// A file the host parsed as a script is sloppy: legacy octal literals and `with` compile.
#[test]
fn script_files_are_sloppy() {
  let code = "// stylex\nconst legacy = 010; with (obj) { read(value); }\n";
  let out = compile(code, json!({"filename": "/app/a.js", "script": true}));
  assert!(code_of(&out).contains("with (obj)"));
  let strict = "'use strict';\nconst legacy = 010; // stylex\n";
  assert!(
    stylex_oxc::transform_json(strict, &json!({"filename": "/app/a.js", "script": true})).is_err()
  );
}

// An unused create alone on its lines is removed with its line break, unless the
// next line could continue the previous statement.
#[test]
fn removed_create_takes_its_line() {
  let code = "import * as stylex from '@stylexjs/stylex';\nconst styles = stylex.create({a: {color: 'red'}});\n// a comment\nexport const x = 1;\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  assert!(
    code_of(&out).contains("'@stylexjs/stylex';\n// a comment"),
    "{}",
    code_of(&out)
  );
  let asi = "import * as stylex from '@stylexjs/stylex';\nif (cond) touch()\nconst unused = stylex.create({a: {color: 'red'}});\n[1].forEach(use);\n";
  let out = compile(asi, json!({"filename": "/app/a.js"}));
  assert!(
    code_of(&out).contains("touch()\n;\n[1]"),
    "{}",
    code_of(&out)
  );
}

// fuzz2 big-4 60ea58d1. With an empty classNamePrefix a class name can be integer-like; Babel
// injects Object.entries(injectedStyles), so such names come first.
#[test]
fn integer_like_class_names_are_injected_first() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const styles = stylex.create({a: {color: 'blue', textAlign: {default: 'abc', '@media (-webkit-min-device-pixel-ratio: 2)': 'red'}}});\n";
  let out = compile(
    code,
    json!({"filename": "/app/a.js", "classNamePrefix": ""}),
  );
  let rules = out["metadata"]["stylex"].as_array().unwrap();
  let names: Vec<&str> = rules.iter().map(|r| r[0].as_str().unwrap()).collect();
  let first_int = names
    .iter()
    .position(|n| n.bytes().all(|b| b.is_ascii_digit()));
  assert!(first_int.is_none_or(|i| i == 0), "{names:?}");
}

// fuzz2 87413c29. sort and toSorted with a comparator move undefined to the end without
// calling the comparator on it, as the spec's SortIndexedProperties does.
#[test]
fn sort_with_a_comparator_puts_undefined_last() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({root: {width: [undefined, 0.5].sort((x, y) => y - x)[0], height: [3, undefined, 1].toSorted((x, y) => x - y).join('-')}});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let ltr: Vec<&str> = out["metadata"]["stylex"]
    .as_array()
    .unwrap()
    .iter()
    .map(|r| r[1]["ltr"].as_str().unwrap())
    .collect();
  assert_eq!(ltr, [".x197jcof{width:.5px}", ".x15lzjd2{height:1-3-}"]);
}

// fuzz3 (tests/repros/parenthesized-props-spread). Babel has no parenthesized nodes, so `{...(stylex.props(x))}` folds
// to attributes like `{...stylex.props(x)}`.
#[test]
fn parenthesized_props_spread_folds() {
  let code = "import * as stylex from '@stylexjs/stylex';\nconst styles = stylex.create({a: {padding: 4}});\nexport function C() { return <div {...((stylex.props(styles.a)))} />; }\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  assert!(
    code_of(&out).contains("<div className=\"xfawy5m\" />"),
    "{}",
    code_of(&out)
  );
  let out = compile(
    code,
    json!({"filename": "/app/a.js", "jsxFoldMarker": true}),
  );
  assert!(
    code_of(&out).contains("{...((__oxs_folded_props__.stylex.props(({"),
    "{}",
    code_of(&out)
  );
}

// fuzz3 (tests/repros/flow-cast-in-props-array). A Flow cast that is itself an argument after Babel's one-level
// array flattening (an array element, or the sx value) is a TypeCastExpression Babel cannot
// resolve, so props() stays. A cast inside a conditional branch is evaluated.
#[test]
fn flow_cast_array_element_and_sx_value_bail() {
  let code = "// @flow\nimport * as stylex from '@stylexjs/stylex';\nconst styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport function A() { return <div {...stylex.props([(styles.a: any)])} />; }\nexport function B() { return <div sx={(styles.a: any)} />; }\nexport function C({x}) { return <div {...stylex.props(x ? (styles.a: any) : styles.b)} />; }\nexport function D() { return <div {...stylex.props([(styles.a)])} />; }\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let text = code_of(&out);
  assert!(
    text.contains("<div {...stylex.props([(styles.a: any)])} />"),
    "{text}"
  );
  assert!(
    text.contains("<div {...stylex.props((styles.a: any))} />"),
    "{text}"
  );
  assert!(text.contains("className: \"xju2f9n\""), "{text}");
  assert!(text.contains("<div className=\"x1e2nbdu\" />"), "{text}");
}

// fuzz3 (tests/repros/dynamic-temp-key-order). Babel hoists dynamic styles' `_temp` objects in the namespace
// object's key order: integer-like keys first, ascending, then the rest as written.
#[test]
fn dynamic_temps_follow_js_key_order() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const styles = stylex.create({\n  dyn: () => ({ color: 'blue' }),\n  b: (x) => ({ color: 'green' }),\n  '10': () => ({ color: 'red' }),\n  '2': () => ({ color: 'pink' }),\n});\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let text = code_of(&out);
  let at = |s: &str| {
    text
      .find(s)
      .unwrap_or_else(|| panic!("{s} missing: {text}"))
  };
  // _temp .. _temp4 hold pink, red, blue, green
  assert!(at("x1prwzq3") > at("xju2f9n"), "{text}");
  assert!(at("xju2f9n") > at("x1e2nbdu"), "{text}");
  assert!(at("x1e2nbdu") > at("x15j3gkr"), "{text}");
  assert!(text.contains("\"2\": () => [_temp,"), "{text}");
  assert!(
    text.contains("b: x => [_temp4,") || text.contains("b: (x) => [_temp4,"),
    "{text}"
  );
}

// fuzz3 (tests/repros/comments-in-folded-spread). Babel replaces only the props() call of a JSX spread, so comments
// inside the braces stay when the result is not plain attributes.
#[test]
fn comments_inside_a_folded_jsx_spread_stay() {
  let code = "import * as stylex from '@stylexjs/stylex';\nconst styles = stylex.create({a: {color: 'red'}, b: {color: 'blue'}});\nexport function C({x}) { return <div {/* c */ ...stylex.props(x ? styles.a : styles.b) /* after */} />; }\n";
  let out = compile(
    code,
    json!({"filename": "/app/a.js", "jsxFoldMarker": true}),
  );
  let text = code_of(&out);
  assert!(
    text.contains("{/* c */ ...__oxs_folded_props__.stylex.props("),
    "{text}"
  );
  assert!(text.contains("]) /* after */}"), "{text}");
}

// tools/fuzz 1gf5b5j (tests/repros/null-boolean-shorthand-legacy-expand). In keyframes with legacy-expand-shorthands, Babel
// expands a boolean shorthand value to booleans and drops them, as it does for null.
#[test]
fn keyframes_boolean_shorthand_is_dropped() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const f = stylex.keyframes({ '50%': { insetInline: true, margin: false, color: 'red' } });\n";
  let out = compile(
    code,
    json!({"filename": "/app/a.js", "styleResolution": "legacy-expand-shorthands"}),
  );
  let ltr = out["metadata"]["stylex"][0][1]["ltr"]
    .as_str()
    .unwrap()
    .to_string();
  assert_eq!(ltr, "@keyframes x1p638ym-B{50%{color:red;}}");
}

// The same for positionTry and viewTransitionClass (tests/repros/null-boolean-shorthand-legacy-expand).
#[test]
fn position_try_and_view_transition_drop_null_and_boolean_shorthands() {
  let opts = json!({"filename": "/app/a.js", "styleResolution": "legacy-expand-shorthands"});
  let out = compile(
    "import * as stylex from '@stylexjs/stylex';\nexport const f = stylex.positionTry({ inset: null, insetInline: true, top: '0' });\n",
    opts.clone(),
  );
  assert_eq!(
    out["metadata"]["stylex"][0][1]["ltr"].as_str().unwrap(),
    "@position-try --x17o73 {top:0;}"
  );
  let out = compile(
    "import * as stylex from '@stylexjs/stylex';\nexport const f = stylex.viewTransitionClass({ group: { margin: true, color: 'red' } });\n",
    opts,
  );
  assert_eq!(
    out["metadata"]["stylex"][0][1]["ltr"].as_str().unwrap(),
    "::view-transition-group(*.x1tp323t){color:red;}"
  );
}

// tools/fuzz corpus mode 14eheu. `import x = require()` inside a TS namespace is a tsc error
// (TS1147) that Babel's parser does not raise, so the file compiles.
#[test]
fn import_require_in_a_namespace_parses() {
  let code = "import * as stylex from '@stylexjs/stylex';\nnamespace N { import x = require('a'); }\nexport const s = stylex.create({a: {color: 'red'}});\n";
  let out = stylex_oxc::transform_json(code, &json!({"filename": "/app/a.ts"}));
  let out = out.expect("compiles");
  assert_eq!(out["metadata"]["stylex"].as_array().unwrap().len(), 1);
}

// fuzz3 (tests/repros/sx-hoist-order). Babel turns `sx` into a props() spread at the element and
// compiles the spreads in attribute order, so a bailed props() spread before the sx prop hoists
// its objects first.
#[test]
fn sx_after_a_bailed_spread_hoists_second() {
  let code = "import * as $x from '@stylexjs/stylex';\nexport function C() { return <span {...$x.props(a, $x.defaultMarker())} sx={[b, $x.defaultMarker()]} />; }\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let text = code_of(&out);
  assert!(
    text.contains("<span {...$x.props(a, _temp)} {...$x.props([b, _temp2])} />"),
    "{text}"
  );
}

// fuzz2 650db130. A bailed props() call whose first array element calls a dynamic style through
// a computed key (`st2[k3]()`): Babel cannot evaluate the dynamic namespace there, as with
// `st2.active`, so the later namespace keeps its null longhands.
#[test]
fn computed_dynamic_namespace_before_a_kept_namespace_keeps_nulls() {
  let code = "import { create, props } from '@stylexjs/stylex';\nconst k3 = 'active';\nconst styles = create({ b2: { flex: 1 } });\nexport const st2 = create({ active: () => ({}) });\nexport function C() {\n  return props([st2[k3](), styles.b2]);\n}\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let text = code_of(&out);
  let direct_code = code.replace("st2[k3]()", "st2.active()");
  let direct_out = compile(&direct_code, json!({"filename": "/app/a.js"}));
  let direct = code_of(&direct_out);
  assert!(direct.contains(": null"), "{direct}");
  assert_eq!(
    text.matches(": null").count(),
    direct.matches(": null").count(),
    "{text}"
  );
}

// fuzz2 34a8bf71. Babel evaluates an arrow function to its `evaluatedFn` closure,
// `(...args) => {...}`: its length is 0 and its name "evaluatedFn".
#[test]
fn evaluated_arrow_length_and_name() {
  let code = "import * as stylex from '@stylexjs/stylex';\nexport const s = stylex.create({ a: { content: typeof (() => 1).length, zIndex: ((a, b) => 1).length, fontFamily: ((a) => 1).name } });\n";
  let out = compile(code, json!({"filename": "/app/a.js"}));
  let css = format!("{}", out["metadata"]);
  assert!(
    css.contains("content:\\\\\\\"number\\\\\\\"") || css.contains("content:\\\"number\\\""),
    "{css}"
  );
  assert!(css.contains("z-index:0"), "{css}");
  assert!(css.contains("font-family:evaluatedFn"), "{css}");
}
