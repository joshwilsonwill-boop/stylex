// Functions that generate messages with parameters

pub fn non_static_value(fn_name: &str) -> String {
  format!(
    "Only static values are allowed inside of {} {}() call.",
    indefinite_article(fn_name),
    fn_name
  )
}

/// `"a"` or `"an"` by the first spelled letter of `name` (fine for StyleX API names).
fn indefinite_article(name: &str) -> &'static str {
  match name.chars().next() {
    Some(c) => match c.to_ascii_lowercase() {
      'a' | 'e' | 'i' | 'o' | 'u' => "an",
      _ => "a",
    },
    None => "a",
  }
}

pub fn non_style_object(fn_name: &str) -> String {
  format!("{}() can only accept an object.", fn_name)
}

/// Rust-only: the printer drops parentheses around TS assertions, so
/// `(create({…}) as Styles).root` would print as `create() as Styles.root`.
pub fn type_asserted_call_value(fn_name: &str) -> String {
  format!(
    "{}() cannot be written inside a type assertion. Bind the call to a variable and assert the variable.",
    fn_name
  )
}

// Static constants
pub static DUPLICATE_CONDITIONAL: &str =
  "The same pseudo selector or at-rule cannot be used more than once.";

pub static ILLEGAL_PROP_VALUE: &str = "A style value can only contain an array, string or number.";

pub static ILLEGAL_PROP_ARRAY_VALUE: &str =
  "A style array value can only contain strings or numbers.";

pub static LINT_UNCLOSED_FUNCTION: &str = "Rule contains an unclosed function";

pub static LINT_UNCLOSED_STRING: &str = "Rule contains an unclosed string";

pub static LINT_VALUE_NESTED_TOO_DEEPLY: &str =
  "Rule contains a value nested more deeply than the compiler supports";

pub static LINT_VALUE_HAS_NO_TOKENS: &str = "Rule contains a value with nothing to normalize";

/// An `!important` Babel's handler cannot remove cleanly (it may be nested, not misplaced).
pub static LINT_IMPORTANT_NOT_LAST: &str =
  "Rule contains an importance annotation the compiler cannot remove from the value";

pub static NO_OBJECT_SPREADS: &str = "Object spreads are not allowed in create() calls.";

pub static POSITION_TRY_INVALID_PROPERTY: &str = "Invalid property in `positionTry()` call. It may only contain, positionAnchor, positionArea, inset properties (top, left, insetInline etc.), margin properties, size properties (height, inlineSize, etc.), and self-alignment properties (alignSelf, justifySelf, placeSelf)";

pub static VALUE_MUST_BE_STRING: &str = "Expected a string value but received a different type.";

pub fn expected_call_expression(fn_name: &str) -> String {
  format!(
    "{}(): Expected a call expression. Ensure the value is a direct function call.",
    fn_name
  )
}
