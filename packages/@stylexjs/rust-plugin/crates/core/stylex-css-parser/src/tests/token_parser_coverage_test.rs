use super::*;
use crate::token_types::{SimpleToken, TokenList};

// Builds a TokenList directly, bypassing the CSS tokenizer.

fn tl(tokens: Vec<SimpleToken>) -> TokenList {
  TokenList {
    tokens,
    current_index: 0,
    depth: 0,
  }
}

#[test]
fn surrounded_by_none_suffix_prefix_fails() {
  let content_parser = tokens::ident();
  let prefix_parser = tokens::colon();
  let surrounded = content_parser.surrounded_by(prefix_parser, None::<TokenParser<SimpleToken>>);
  let mut tl = self::tl(vec![SimpleToken::Ident("foo".to_string())]);
  let result = (surrounded.run)(&mut tl);
  assert!(result.is_err());

  let mut tl = self::tl(vec![
    SimpleToken::Colon,
    SimpleToken::Ident("foo".to_string()),
    SimpleToken::Colon,
  ]);
  assert!((surrounded.run)(&mut tl).is_ok());
  let mut tl = self::tl(vec![SimpleToken::Colon, SimpleToken::Colon]);
  assert!((surrounded.run)(&mut tl).is_err());
  let mut tl = self::tl(vec![
    SimpleToken::Colon,
    SimpleToken::Ident("foo".to_string()),
  ]);
  assert!((surrounded.run)(&mut tl).is_err());
}

// consume_next_token never returns Err, so only the Ok(None) arm is reachable here.

// SetOfParsers::separated_by's "incomplete" error is unreachable: a miss returns early.

// SetOfParsers::as_token_parser's "incomplete" error is unreachable for the same reason.

// token(): the Err arm is unreachable, as consume_next_token always returns Ok.

// debug_log_result: messages are read back, so the arguments are covered, not only the arm.
