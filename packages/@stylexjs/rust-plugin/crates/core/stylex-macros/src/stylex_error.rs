//! The `StyleXError` type and the helpers that report it on stderr and across the NAPI boundary.

use colored::Colorize;
use std::{borrow::Cow, fmt};
use stylex_constants::logger::STYLEX_LOG_PREFIX;

/// A user-facing StyleX diagnostic, displayed as `[StyleX] key > path > message` and its location.
#[derive(Debug, Clone)]
pub struct StyleXError {
  pub message: Cow<'static, str>,
  pub file: Option<Cow<'static, str>>,
  pub key_path: Option<Vec<String>>,
  pub line: Option<usize>,
  pub col: Option<usize>,
  pub source_location: Option<Cow<'static, str>>,
}

impl StyleXError {
  pub fn with_location(
    mut self,
    file: impl Into<Cow<'static, str>>,
    line: usize,
    col: usize,
  ) -> Self {
    self.file = Some(file.into());
    self.line = Some(line);
    self.col = Some(col);
    self
  }

  pub fn with_key_path(mut self, key_path: impl Into<Vec<String>>) -> Self {
    self.key_path = Some(key_path.into());
    self
  }

  pub fn with_source_location(mut self, source_location: impl Into<Cow<'static, str>>) -> Self {
    self.source_location = Some(source_location.into());
    self
  }
}

#[cfg_attr(coverage_nightly, coverage(off))]
impl fmt::Display for StyleXError {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    write!(f, "{} ", "[StyleX]".bright_blue().bold())?;

    if let Some(ref keys) = self.key_path {
      for key in keys {
        write!(f, "{} > ", key.dimmed().cyan())?;
      }
    }

    write!(f, "{}", self.message.as_ref().red())?;

    if let Some(ref file) = self.file {
      let file = file.as_ref();
      match (self.line, self.col) {
        (Some(line), Some(col)) => {
          write!(f, "\n  --> {file}:{line}:{col}")?;
        },
        (Some(line), None) => {
          write!(f, "\n  --> {file}:{line}")?;
        },
        _ => {
          write!(f, "\n  --> {file}")?;
        },
      }
    }

    if let Some(ref src) = self.source_location
      && log::log_enabled!(log::Level::Info)
    {
      write!(
        f,
        "\n{}: {}",
        "[Stack trace]".dimmed().yellow(),
        src.as_ref()
      )?;
    }

    Ok(())
  }
}

impl std::error::Error for StyleXError {}

/// Whether a [`SuppressPanicStderr`] guard is alive on this thread.
pub fn is_panic_stderr_suppressed() -> bool {
  SUPPRESS_PANIC_STDERR.with(|f| f.get())
}

/// An RAII guard that silences panic-hook stderr output while it is alive.
/// Guards nest: dropping one restores the state it found.
pub struct SuppressPanicStderr {
  /// The suppression in force before this guard, restored when it drops.
  previous: bool,
}

impl SuppressPanicStderr {
  pub fn new() -> Self {
    Self {
      previous: SUPPRESS_PANIC_STDERR.with(|f| f.replace(true)),
    }
  }
}

impl Default for SuppressPanicStderr {
  fn default() -> Self {
    Self::new()
  }
}

impl Drop for SuppressPanicStderr {
  fn drop(&mut self) {
    SUPPRESS_PANIC_STDERR.with(|f| f.set(self.previous));
  }
}

/// Strip ANSI escape sequences from a string.
fn strip_ansi(s: &str) -> Cow<'_, str> {
  if !s.as_bytes().contains(&b'\x1B') {
    return Cow::Borrowed(s);
  }

  let mut result = String::with_capacity(s.len());
  let mut chars = s.chars().peekable();
  while let Some(ch) = chars.next() {
    if ch == '\x1B' && chars.peek() == Some(&'[') {
      chars.next();
      for c in chars.by_ref() {
        if c == 'm' {
          break;
        }
      }
    } else {
      result.push(ch);
    }
  }
  Cow::Owned(result)
}

/// Extracts a plain-text message from a caught panic payload, adding `[StyleX]` if it is missing.
pub fn format_panic_message(error: &Box<dyn std::any::Any + Send>) -> String {
  let raw = match error.downcast_ref::<String>() {
    Some(s) => s.as_str(),
    None => match error.downcast_ref::<&str>() {
      Some(s) => *s,
      None => {
        return format!("{} Unknown error during transformation", STYLEX_LOG_PREFIX);
      },
    },
  };

  let plain = strip_ansi(raw);

  if plain.contains(STYLEX_LOG_PREFIX) {
    plain.into_owned()
  } else {
    format!("{} {}", STYLEX_LOG_PREFIX, plain)
  }
}

/// Renders every diagnostic this module colours as plain text, process-wide.
/// Call it before asserting on rendered output, because colouring depends on the terminal.
pub fn disable_colour_output() {
  colored::control::set_override(false);
}

// Panic-output suppression, used around `catch_unwind` at the NAPI boundary.

thread_local! {
  static SUPPRESS_PANIC_STDERR: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg(test)]
#[path = "tests/stylex_error_test.rs"]
mod tests;
