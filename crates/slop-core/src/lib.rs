//! Pure, zero-I/O deterministic scoring engine for `slop-detect`.
//!
//! Compiles identically on native targets (CLI, MCP, hooks, raw CDP runner)
//! and `wasm32-unknown-unknown` (Cloudflare Workers, browser/IDE extensions).

pub mod aeo;
pub mod color;
pub mod copy;
pub mod craft;
pub mod design;
pub mod design_md;
pub mod fixes;
pub mod verdict;

pub const DEFINITIONS_VERSION: &str = "2026.11";
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const SCAN_SCHEMA_VERSION: u32 = 1;
pub const SCANNER_USER_AGENT: &str = "SlopDetector/0.9.2 (+https://slop-detect.com/bot)";
pub const AEO_SCANNER_USER_AGENT: &str = "SlopDetector-AEO/1.0 (+https://slop-detect.com/bot)";

/// Strip ANSI escape sequences, ASCII/C1 control characters, and Unicode BiDi controls,
/// collapsing whitespace into single spaces and truncating safely on a UTF-8 boundary.
pub fn sanitize_scalar(raw: &str, max_len: usize) -> String {
    let mut cleaned = String::with_capacity(raw.len().min(max_len));
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        // Strip ESC CSI / OSC ANSI escape sequences
        if c == '\x1b' {
            if let Some(&next) = chars.peek() {
                if next == '[' {
                    chars.next();
                    for ch in chars.by_ref() {
                        if ('@'..='~').contains(&ch) {
                            break;
                        }
                    }
                    continue;
                } else if next == ']' {
                    chars.next();
                    while let Some(ch) = chars.next() {
                        if ch == '\x07' {
                            break;
                        }
                        if ch == '\x1b' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                    continue;
                }
            }
            continue;
        }
        if matches!(
            c,
            '\u{202a}'..='\u{202e}'
                | '\u{2066}'..='\u{2069}'
                | '\u{200e}'
                | '\u{200f}'
                | '\u{061c}'
        ) {
            continue;
        }
        if c == '\r' || c == '\n' || c == '\t' {
            cleaned.push(' ');
            continue;
        }
        if c.is_control() {
            continue;
        }
        cleaned.push(c);
    }

    let mut out = String::with_capacity(cleaned.len().min(max_len));
    let mut prev_space = true;
    for ch in cleaned.chars() {
        if ch.is_whitespace() {
            if !prev_space {
                if out.len() >= max_len {
                    break;
                }
                out.push(' ');
                prev_space = true;
            }
        } else {
            if out.len() + ch.len_utf8() > max_len {
                break;
            }
            out.push(ch);
            prev_space = false;
        }
    }
    out.trim_end().to_string()
}

/// POSIX single-quoted shell argument from a sanitized scalar.
pub fn shell_quote_arg(raw: &str) -> String {
    let safe = sanitize_scalar(raw, 2048);
    format!("'{}'", safe.replace('\'', "'\\''"))
}

/// Escape message data in GitHub Actions workflow commands (`::error ...::message`).
pub fn escape_github_data(raw: &str) -> String {
    sanitize_scalar(raw, 4096)
        .replace('%', "%25")
        .replace('\r', "%0D")
        .replace('\n', "%0A")
}

/// Escape property values in GitHub Actions workflow commands (`file=...,title=...`).
pub fn escape_github_property(raw: &str) -> String {
    escape_github_data(raw)
        .replace(':', "%3A")
        .replace(',', "%2C")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlockedResult {
    pub code: &'static str,
    pub reason: String,
    pub hint: &'static str,
}

const LET_US_IN: &str = "If it is your site, let our browser through (see slop-detect.com/bot) or scan a preview without that check.";

/// Anti-bot challenge / dead-page detector (mirrors `packages/core/src/page-script.ts`).
pub fn detect_blocked(raw: &serde_json::Value) -> Option<BlockedResult> {
    let title = raw
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let h1 = raw
        .get("h1Text")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let visible_count = raw
        .get("visibleCount")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);

    let patterns_with_evidence = raw
        .get("signals")
        .and_then(|v| v.as_object())
        .map(|map| {
            map.values()
                .filter(|sig| {
                    sig.as_object().is_some_and(|o| {
                        o.keys().any(|k| k != "triggered" && k != "error")
                    })
                })
                .count()
        })
        .unwrap_or(0);

    const CF_MARKERS: &[&str] = &[
        "Just a moment...",
        "Attention Required! | Cloudflare",
        "Please Wait... | Cloudflare",
        "Access denied | Cloudflare",
        "Sorry, you have been blocked",
    ];
    if CF_MARKERS.iter().any(|m| title.contains(m)) {
        return Some(BlockedResult {
            code: "cloudflare_challenge",
            reason: "The site answered with a Cloudflare bot challenge instead of the page."
                .to_string(),
            hint: LET_US_IN,
        });
    }

    let lower_title = title.to_ascii_lowercase();
    if (lower_title.contains("access denied")
        || lower_title.contains("forbidden")
        || lower_title.contains("akamai"))
        && visible_count < 20
    {
        return Some(BlockedResult {
            code: "access_blocked",
            reason: format!(
                "The site refused to show the page. It answered \"{}\".",
                sanitize_scalar(title, 80)
            ),
            hint: LET_US_IN,
        });
    }

    let no_content = title.is_empty() && h1.is_empty();
    let thin_dom = visible_count < 10;
    let thin_signals = patterns_with_evidence < 4;
    if no_content || thin_dom || thin_signals {
        let reason = if no_content {
            "The page came back empty (no title, no H1, nothing to see)."
        } else if thin_dom {
            "There is too little content on that page to judge."
        } else {
            "The page loaded, but our rules could not characterize it. Too few of them found something to measure."
        };
        return Some(BlockedResult {
            code: "empty_page",
            reason: reason.to_string(),
            hint: "It may need a sign-in, or draw its content with scripts that did not run. Try a public page, such as the home page.",
        });
    }

    None
}
