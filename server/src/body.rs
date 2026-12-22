//! The JSON body of a request, read the forgiving way the clients rely on: a missing field and a field of the
//! wrong type both count as "not given".

use std::borrow::Cow;

use serde_json::{Map, Value};

#[derive(Default)]
pub struct Body(Map<String, Value>);

impl Body {
    /// None when the bytes are not a JSON object or array. An array has no fields.
    pub fn parse(bytes: &[u8]) -> Option<Self> {
        match serde_json::from_slice(&replace_lone_surrogates(bytes)).ok()? {
            Value::Object(fields) => Some(Self(fields)),
            Value::Array(_) => Some(Self::default()),
            _ => None,
        }
    }

    pub fn fields(&self) -> &Map<String, Value> {
        &self.0
    }

    /// The field when present, `null` included.
    pub fn get(&self, key: &str) -> Option<&Value> {
        self.0.get(key)
    }

    pub fn str(&self, key: &str) -> Option<&str> {
        self.get(key)?.as_str()
    }

    /// The text as given, or None when it is blank.
    pub fn text(&self, key: &str) -> Option<&str> {
        self.get(key).and_then(text)
    }

    pub fn number(&self, key: &str) -> Option<f64> {
        self.get(key)?.as_f64()
    }

    /// A "YYYY-MM-DD" value.
    pub fn date(&self, key: &str) -> Option<&str> {
        self.str(key).filter(|v| is_date(v))
    }

    pub fn truthy(&self, key: &str) -> bool {
        self.get(key).is_some_and(truthy)
    }

    pub fn array(&self, key: &str) -> Option<&Vec<Value>> {
        self.get(key)?.as_array()
    }
}

pub fn text(value: &Value) -> Option<&str> {
    value.as_str().filter(|v| !v.trim().is_empty())
}

pub fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64() != Some(0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

pub fn is_date(value: &str) -> bool {
    value.len() == 10
        && value
            .bytes()
            .enumerate()
            .all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() })
}

/// JavaScript strings may hold half of an emoji, which JSON.stringify writes as a lone `\ud83d` and serde_json
/// refuses. Swap such halves for U+FFFD so that one cut emoji does not make a whole wiki page unsavable.
fn replace_lone_surrogates(json: &[u8]) -> Cow<'_, [u8]> {
    fn unit(json: &[u8], at: usize) -> Option<u16> {
        let hex = json.get(at..at + 6)?.strip_prefix(b"\\u")?;
        u16::from_str_radix(str::from_utf8(hex).ok()?, 16).ok()
    }
    let mut out: Option<Vec<u8>> = None;
    let mut copied = 0;
    let mut i = 0;
    while i < json.len() {
        if json[i] != b'\\' {
            i += 1;
            continue;
        }
        match unit(json, i) {
            Some(0xD800..=0xDBFF) if matches!(unit(json, i + 6), Some(0xDC00..=0xDFFF)) => i += 12,
            Some(0xD800..=0xDFFF) => {
                let out = out.get_or_insert_with(|| Vec::with_capacity(json.len()));
                out.extend_from_slice(&json[copied..i]);
                out.extend_from_slice(b"\\ufffd");
                i += 6;
                copied = i;
            }
            Some(_) => i += 6,
            None => i += 2,
        }
    }
    match out {
        Some(mut out) => {
            out.extend_from_slice(&json[copied..]);
            Cow::Owned(out)
        }
        None => Cow::Borrowed(json),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn halves_of_emoji_become_replacement_characters() {
        let parsed = |json: &str| Body::parse(json.as_bytes()).unwrap().str("t").unwrap().to_owned();
        assert_eq!(parsed(r#"{"t":"a\ud83db"}"#), "a\u{fffd}b");
        assert_eq!(parsed(r#"{"t":"\ude00\ud83d\ude00\uD83D"}"#), "\u{fffd}😀\u{fffd}");
        assert_eq!(parsed(r#"{"t":"\\ud83d \u0041"}"#), "\\ud83d A", "an escaped backslash is not an escape");
        assert!(matches!(replace_lone_surrogates(br#"{"t":"\ud83d\ude00"}"#), Cow::Borrowed(_)));
        assert!(Body::parse(br#"{"t":"\ud8"#).is_none());
    }

    #[test]
    fn dates_are_strict() {
        assert!(is_date("2026-12-03"));
        for bad in ["2026-1-03", "2026-12-03T", "2026/12/03", "２026-12-3", ""] {
            assert!(!is_date(bad), "{bad}");
        }
    }
}
