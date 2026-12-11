use std::hash::{Hash, Hasher};

use serde::{Deserialize, Serialize, Serializer};

use crate::enums::data_structures::injectable_style::{
  InjectableStyleBaseKind, InjectableStyleKind,
};
use stylex_utils::hash::hash_f64;

fn f64_to_int<S>(priority: &f64, serializer: S) -> Result<S::Ok, S::Error>
where
  S: Serializer,
{
  if priority.fract() == 0.0 {
    serializer.serialize_i32(*priority as i32)
  } else {
    serializer.serialize_f64(*priority)
  }
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]

pub struct MetaData {
  class_name: String,
  style: InjectableStyleBaseKind,
  #[serde(serialize_with = "f64_to_int")]
  priority: f64,
}

#[cfg_attr(coverage_nightly, coverage(off))]
impl Hash for MetaData {
  fn hash<H: Hasher>(&self, state: &mut H) {
    self.class_name.hash(state);
    self.style.hash(state);
    hash_f64(self.priority);
  }
}

impl Eq for MetaData {}

impl MetaData {
  pub fn new(class_name: impl Into<String>, injectable_style: InjectableStyleKind) -> Self {
    Self {
      class_name: class_name.into(),
      priority: injectable_style.priority(),
      style: InjectableStyleBaseKind::from(injectable_style),
    }
  }

  pub fn get_priority(&self) -> &f64 {
    &self.priority
  }
}
