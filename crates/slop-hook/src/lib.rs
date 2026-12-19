//! Sub-15ms coding-agent hook engine (Claude Code, Cursor, Codex, Gemini, VS Code).
//!
//! Reads hook JSON from stdin. On `PostToolUse`, runs `slop-static` on the edited
//! file in <15ms (zero Node, zero browser). On `Stop`, optionally runs a native
//! CDP check when `SLOP_LOCAL_URL` is configured. Never crashes or blocks on
//! missing config.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use slop_browser::{is_loopback_http_url, scan_url_cdp, BrowserScanOptions};
use slop_core::sanitize_scalar;
use slop_static::{check_path, StaticCheckOptions};
use std::env;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct HookPayload {
    #[serde(default)]
    pub hook_event_name: Option<String>,
    #[serde(default)]
    pub tool_name: Option<String>,
    #[serde(default)]
    pub tool_input: Option<Value>,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub stop_hook_active: bool,
    #[serde(default)]
    pub loop_count: u32,
}

fn resolve_confined_hook_file(raw_file: &str, cwd: Option<&str>) -> Option<PathBuf> {
    let root_base = cwd
        .map(PathBuf::from)
        .filter(|p| !p.as_os_str().is_empty())
        .or_else(|| env::current_dir().ok())?;
    let canon_root = fs::canonicalize(&root_base).ok()?;
    let candidate = {
        let p = Path::new(raw_file);
        if p.is_absolute() {
            p.to_path_buf()
        } else {
            canon_root.join(p)
        }
    };
    let meta = fs::symlink_metadata(&candidate).ok()?;
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return None;
    }
    let canon_file = fs::canonicalize(&candidate).ok()?;
    if !canon_file.starts_with(&canon_root) {
        return None;
    }
    Some(canon_file)
}

pub fn run_hook_from_str(stdin_str: &str) -> Option<Value> {
    let trimmed = stdin_str.trim();
    if trimmed.is_empty() {
        return None;
    }
    let payload: HookPayload = serde_json::from_str(trimmed).ok()?;
    let event = payload.hook_event_name.as_deref().unwrap_or("");

    // Fast path: PostToolUse file edit -> sub-15ms static lint (paste artifacts + DESIGN.md drift)
    if event.eq_ignore_ascii_case("PostToolUse") {
        let file_path = payload
            .tool_input
            .as_ref()
            .and_then(|ti| {
                ti.get("file_path")
                    .or_else(|| ti.get("path"))
                    .or_else(|| ti.get("target_file"))
                    .and_then(|v| v.as_str())
            })?;
        let path = resolve_confined_hook_file(file_path, payload.cwd.as_deref())?;
        let report = check_path(
            &path,
            &StaticCheckOptions {
                design_md: None,
                check_colors: true,
                max_files: 1,
            },
        );
        if report.diagnostics.is_empty() {
            return None;
        }
        let summary_lines: Vec<String> = report
            .diagnostics
            .iter()
            .take(5)
            .map(|d| {
                format!(
                    "[{}] {}:{} {} — {}",
                    d.severity,
                    d.line,
                    d.col,
                    sanitize_scalar(&d.rule_id, 96),
                    sanitize_scalar(&d.message, 240)
                )
            })
            .collect();
        let safe_file = sanitize_scalar(file_path, 300);
        let note = format!(
            "slop-detect static hook ({} ms, {} error(s), {} warning(s)) on {}:\n{}",
            report.elapsed_ms,
            report.errors,
            report.warnings,
            safe_file,
            summary_lines.join("\n")
        );
        return Some(json!({
            "hookSpecificOutput": {
                "hookEventName": "PostToolUse",
                "additionalContext": note,
            }
        }));
    }

    // Turn-end Stop hook: if SLOP_LOCAL_URL is set to a loopback http(s) URL, run native CDP scan.
    // Guard against Stop-hook re-entry loops via stop_hook_active / loop_count.
    if event.eq_ignore_ascii_case("Stop") {
        if payload.stop_hook_active || payload.loop_count > 0 {
            return None;
        }
        let target_url = env::var("SLOP_LOCAL_URL").ok()?;
        let target_url = target_url.trim();
        if target_url.is_empty() || !is_loopback_http_url(target_url) {
            return None;
        }
        let opts = BrowserScanOptions {
            include_copy: true,
            include_craft: false,
            ..Default::default()
        };
        if let Ok(res) = scan_url_cdp(target_url, &opts) {
            if res.score >= 10 {
                let flagged: Vec<&str> = res
                    .design
                    .patterns
                    .iter()
                    .filter(|p| p.triggered && p.status == "fail")
                    .map(|p| p.id.as_str())
                    .take(5)
                    .collect();
                let note = format!(
                    "slop-detect CDP check on {}: score={}/100 ({}, {}), flagged=[{}], {} ms",
                    sanitize_scalar(&res.url, 300),
                    res.score,
                    res.tier,
                    res.grade,
                    flagged.join(", "),
                    res.elapsed_ms
                );
                return Some(json!({
                    "systemMessage": note
                }));
            }
        }
    }

    None
}

pub fn run_hook_stdio() -> i32 {
    let mut buf = String::new();
    let _ = io::stdin().take(512 * 1024).read_to_string(&mut buf);
    if let Some(out) = run_hook_from_str(&buf) {
        println!("{}", out);
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn post_tool_use_catches_leak_in_milliseconds() {
        let temp_dir = env::temp_dir();
        let file = temp_dir.join(format!("slop-hook-test-{}.html", std::process::id()));
        fs::write(
            &file,
            "<p>Welcome to [Company Name]! :contentReference[oaicite:1]{index=1}</p>",
        )
        .unwrap();
        let payload = json!({
            "hook_event_name": "PostToolUse",
            "tool_name": "Write",
            "cwd": temp_dir.to_string_lossy(),
            "tool_input": { "file_path": file.to_string_lossy() }
        })
        .to_string();
        let out = run_hook_from_str(&payload);
        let _ = fs::remove_file(&file);
        let out = out.expect("hook should emit diagnostic context");
        let ctx = out["hookSpecificOutput"]["additionalContext"].as_str().unwrap();
        assert!(ctx.contains("copy.chatbot_markup_leak"), "{ctx}");
        assert!(ctx.contains("copy.unfilled_placeholders"), "{ctx}");
    }

    #[test]
    fn post_tool_use_rejects_paths_outside_cwd_and_stop_honors_loop_guard() {
        let sub = env::temp_dir().join(format!("slop-hook-sub-{}", std::process::id()));
        let outside = env::temp_dir().join(format!("slop-hook-outside-{}.html", std::process::id()));
        let _ = fs::create_dir_all(&sub);
        fs::write(&outside, "<p>:contentReference[oaicite:1]{index=1}</p>").unwrap();
        let escape_payload = json!({
            "hook_event_name": "PostToolUse",
            "cwd": sub.to_string_lossy(),
            "tool_input": { "file_path": outside.to_string_lossy() }
        })
        .to_string();
        assert!(run_hook_from_str(&escape_payload).is_none());
        let _ = fs::remove_file(&outside);
        let _ = fs::remove_dir_all(&sub);

        let stop_loop = json!({
            "hook_event_name": "Stop",
            "stop_hook_active": true
        })
        .to_string();
        assert!(run_hook_from_str(&stop_loop).is_none());
    }
}
