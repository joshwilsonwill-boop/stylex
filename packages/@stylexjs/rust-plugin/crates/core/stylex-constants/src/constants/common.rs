pub static DEFAULT_INJECT_PATH: &str = "@stylexjs/stylex/lib/stylex-inject";
use once_cell::sync::Lazy;
use phf::phf_set;

// Using MDN data as a source of truth to populate the above sets
// by group in alphabetical order:

pub static VALID_CALLEES: phf::Set<&'static str> = phf_set! {

  "String", "Number", "Math", "Object", "Array"
};

/// Globals recognised only as a value, e.g. `[…].filter(Boolean)`; Babel never folds `Boolean(x)`.
pub static VALUE_ONLY_GLOBALS: phf::Set<&'static str> = phf_set! {
  "Boolean"
};

/// Array methods that mutate their receiver, disqualifying the binding as a constant.
pub static MUTATING_ARRAY_METHODS: phf::Set<&'static str> = phf_set! {
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
};

pub static ROOT_FONT_SIZE: i8 = 16;

pub static COLOR_FUNCTION_LISTED_NORMALIZED_PROPERTY_VALUES: Lazy<[&str; 9]> = Lazy::new(|| {
  [
    "oklch",
    "lch",
    "oklab",
    "hsla",
    "radial-gradient",
    "hwb",
    "lab",
    "clamp",
    "hsl",
  ]
});

/// Color functions supporting relative syntax (`rgb(from red r g b)`); SWC cannot parse it,
/// so these values are only re-spaced.
pub static COLOR_RELATIVE_VALUE_FUNCTIONS: Lazy<[&str; 10]> = Lazy::new(|| {
  [
    "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color",
  ]
});

pub static CSS_CONTENT_FUNCTIONS: Lazy<[&str; 7]> = Lazy::new(|| {
  [
    "attr(",
    "counter(",
    "counters(",
    "url(",
    "linear-gradient(",
    "image-set(",
    "var(--",
  ]
});

pub static CSS_CONTENT_KEYWORDS: Lazy<[&str; 11]> = Lazy::new(|| {
  [
    "normal",
    "none",
    "open-quote",
    "close-quote",
    "no-open-quote",
    "no-close-quote",
    "inherit",
    "initial",
    "revert",
    "revert-layer",
    "unset",
  ]
});

/// Custom property for the logical float/clear polyfill's start direction (`left` in LTR).
pub static LOGICAL_FLOAT_START_VAR: &str = "--stylex-logical-start";

/// Custom property for the logical float/clear polyfill's end direction (`right` in LTR).
pub static LOGICAL_FLOAT_END_VAR: &str = "--stylex-logical-end";
