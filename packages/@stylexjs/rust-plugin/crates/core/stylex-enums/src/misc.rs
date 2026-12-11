#[derive(Debug, PartialEq)]
pub enum BinaryExprType {
  Number(f64),
  /// A comparison result, a boolean as in JS (coerced to `1`/`0` only by readers).
  Boolean(bool),
  /// A concatenation with its measured length, so `+` chains measure each operand once.
  String {
    text: String,
    /// UTF-16 code units of `text` (JS length).
    units: usize,
  },
  Null,
}

impl BinaryExprType {}
