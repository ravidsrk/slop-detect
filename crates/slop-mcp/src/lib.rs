//! Native zero-Node stdio JSON-RPC 2.0 MCP server for `slop-detect`.
//!
//! Runs completely offline by default using `slop-browser` (raw CDP),
//! `slop-aeo` (native HTTP), and `slop-static` (<15ms source/token linting).

use serde_json::{json, Value};
use slop_aeo::run_aeo_audit;
use slop_browser::{scan_url_cdp, validate_scan_url, BrowserScanOptions, ValidatedScanUrl};
use slop_core::design::DESIGN_PATTERNS;
use slop_core::design_md::{
    diff_design_md, extract_dtcg_tokens, generate_design_md, lint_design_md,
};
use slop_core::fixes::{build_avoid_list, build_fix_prompt};
use slop_core::{sanitize_scalar, DEFINITIONS_VERSION, ENGINE_VERSION};
use slop_static::{check_path, StaticCheckOptions};
use std::env;
use std::fs;
use std::io::{self, BufRead, Read, Write};
use std::path::{Path, PathBuf};

const MAX_STDIO_LINE_BYTES: usize = 2 * 1024 * 1024;
const MAX_DESIGN_MD_BYTES: u64 = 512 * 1024;

fn resolve_confined_path(raw: &str, require_file: bool) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("path must not be empty".to_string());
    }
    let root = env::current_dir()
        .and_then(fs::canonicalize)
        .map_err(|e| format!("failed to resolve workspace root: {}", e))?;
    let candidate = {
        let p = Path::new(trimmed);
        if p.is_absolute() {
            p.to_path_buf()
        } else {
            root.join(p)
        }
    };
    let meta = fs::symlink_metadata(&candidate)
        .map_err(|e| format!("could not stat '{}': {}", sanitize_scalar(trimmed, 200), e))?;
    if meta.file_type().is_symlink() {
        return Err(format!(
            "refusing to follow symlink '{}'",
            sanitize_scalar(trimmed, 200)
        ));
    }
    if require_file && !meta.file_type().is_file() {
        return Err(format!(
            "expected a regular file at '{}'",
            sanitize_scalar(trimmed, 200)
        ));
    }
    let canon = fs::canonicalize(&candidate)
        .map_err(|e| format!("could not resolve '{}': {}", sanitize_scalar(trimmed, 200), e))?;
    if !canon.starts_with(&root) {
        return Err(format!(
            "path '{}' escapes the current workspace root",
            sanitize_scalar(trimmed, 200)
        ));
    }
    Ok(canon)
}

fn read_confined_design_md(raw: &str) -> Result<String, String> {
    let path = resolve_confined_path(raw, true)?;
    let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > MAX_DESIGN_MD_BYTES {
        return Err("DESIGN.md exceeds 512 KB limit".to_string());
    }
    fs::read_to_string(&path)
        .map_err(|e| format!("could not read DESIGN.md '{}': {}", sanitize_scalar(raw, 200), e))
}

fn validate_mcp_scan_url(raw: &str) -> Result<String, String> {
    match validate_scan_url(raw).map_err(|e| e.to_string())? {
        ValidatedScanUrl::Http(u) => Ok(u),
        ValidatedScanUrl::File(path, normalized) => {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_lowercase())
                .unwrap_or_default();
            if !matches!(ext.as_str(), "html" | "htm") {
                return Err("file:// scans are limited to .html/.htm files inside the workspace".to_string());
            }
            let _ = resolve_confined_path(&path.to_string_lossy(), true)?;
            Ok(normalized)
        }
    }
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "scan_page",
            "title": "Scan Page for Default-Template Patterns (Native CDP)",
            "description": "Score a landing page offline via native Chrome CDP across Design, Copy, Craft floor, and optional DESIGN.md compliance. Lower design/copy scores are better (Clean 0-9, Mild 10-27, Heavy 28+).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "url": { "type": "string", "description": "http://, https://, or file:// URL to scan." },
                    "axes": {
                        "type": "array",
                        "items": { "type": "string", "enum": ["design", "copy", "craft"] },
                        "description": "Axes to score (default: [\"design\"])."
                    },
                    "design_md_path": { "type": "string", "description": "Optional local path to DESIGN.md or tokens.json." }
                },
                "required": ["url"],
                "additionalProperties": false
            }
        },
        {
            "name": "check_static",
            "title": "Static Source, DESIGN.md & Paste-Artifact Check",
            "description": "Sub-20ms static check over a local file or directory for DESIGN.md lint errors, hardcoded off-palette colors (Oklab ΔE), and zero-taste chatbot paste artifacts.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "File or directory path to check (default: \".\")." },
                    "design_md_path": { "type": "string", "description": "Optional DESIGN.md / tokens.json path." },
                    "check_colors": { "type": "boolean", "description": "Check hardcoded CSS/JSX colors against DESIGN.md palette (default: true)." }
                },
                "required": [],
                "additionalProperties": false
            }
        },
        {
            "name": "check_aeo",
            "title": "Check AEO Crawler & Citation Eligibility",
            "description": "Check technical AEO eligibility over native HTTP (no browser): reachability, edge access, RFC 9309 robots.txt, indexability, preview directives, server-rendered text, Markdown twin, /llms.txt, and prompt-injection checks. Higher score is better (0-100).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "url": { "type": "string", "description": "http:// or https:// URL to check." }
                },
                "required": ["url"],
                "additionalProperties": false
            }
        },
        {
            "name": "lint_design_md",
            "title": "Lint a DESIGN.md File",
            "description": "Statically lint DESIGN.md text offline: broken token refs, circular aliases, component WCAG contrast <4.5:1, orphaned palette tokens, and specVersion.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "design_md": { "type": "string", "description": "Full DESIGN.md markdown/frontmatter text." }
                },
                "required": ["design_md"],
                "additionalProperties": false
            }
        },
        {
            "name": "diff_design_md",
            "title": "Diff Two DESIGN.md Files",
            "description": "Compare two DESIGN.md documents token-by-token and flag breaking removals or value changes.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "base_design_md": { "type": "string" },
                    "head_design_md": { "type": "string" }
                },
                "required": ["base_design_md", "head_design_md"],
                "additionalProperties": false
            }
        },
        {
            "name": "check_design_system",
            "title": "Check DESIGN.md System Compliance (Native CDP)",
            "description": "Verify a rendered page offline against a local DESIGN.md or W3C DTCG tokens.json in Oklab ΔE.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "url": { "type": "string", "description": "Page URL to scan." },
                    "design_md_path": { "type": "string", "description": "Local path to DESIGN.md or tokens.json." }
                },
                "required": ["url", "design_md_path"],
                "additionalProperties": false
            }
        },
        {
            "name": "extract_design_system",
            "title": "Extract DESIGN.md & DTCG Tokens from a Page (Native CDP)",
            "description": "Bootstrap a WCAG-accessible DESIGN.md and W3C DTCG 2025.10 tokens.json from live computed DOM tokens.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "url": { "type": "string", "description": "Page URL to extract tokens from." },
                    "name": { "type": "string", "description": "Optional design system name." },
                    "format": { "type": "string", "enum": ["design_md", "dtcg", "both"] }
                },
                "required": ["url"],
                "additionalProperties": false
            }
        },
        {
            "name": "fix_prompt",
            "title": "Build Deterministic Remediation Prompt",
            "description": "Build a copy-paste fix prompt or <=120-word avoid list from triggered pattern IDs or a live URL.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "url": { "type": "string" },
                    "patterns": { "type": "array", "items": { "type": "string" } },
                    "brief": { "type": "boolean", "description": "true returns <=120-word avoid list." }
                },
                "required": [],
                "additionalProperties": false
            }
        }
    ])
}

pub fn handle_rpc_request(req: &Value) -> Option<Value> {
    let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let id = req.get("id").cloned();

    // JSON-RPC notifications have no id -> no reply
    if id.is_none() || method.starts_with("notifications/") {
        return None;
    }
    let id = id.unwrap();

    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": "2025-03-26",
            "capabilities": {
                "tools": { "listChanged": false },
                "resources": { "listChanged": false }
            },
            "serverInfo": {
                "name": "slop-detect-native",
                "version": ENGINE_VERSION
            },
            "instructions": "Native offline Rust MCP server for slop-detect. Use check_static (<20ms) while editing files, scan_page (native Chrome CDP) to verify rendered UI, check_aeo for technical crawler eligibility, and lint_design_md / diff_design_md for design token governance."
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tool_definitions() })),
        "resources/list" => Ok(json!({
            "resources": [
                {
                    "uri": "slop://spec/patterns",
                    "name": "Slop Detector Pattern Catalogue",
                    "mimeType": "application/json",
                    "description": "Live pattern counts, weights, and lifecycle statuses from slop-core."
                }
            ]
        })),
        "resources/read" => {
            let uri = req
                .pointer("/params/uri")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if uri == "slop://spec/patterns" {
                let items: Vec<Value> = DESIGN_PATTERNS
                    .iter()
                    .map(|p| {
                        json!({
                            "id": p.id,
                            "label": p.label,
                            "weight": p.weight,
                            "status": p.status,
                            "category": p.category
                        })
                    })
                    .collect();
                let body = json!({
                    "definitionsVersion": DEFINITIONS_VERSION,
                    "engineVersion": ENGINE_VERSION,
                    "designPatternCount": DESIGN_PATTERNS.len(),
                    "designPatterns": items
                })
                .to_string();
                Ok(json!({
                    "contents": [{ "uri": uri, "mimeType": "application/json", "text": body }]
                }))
            } else {
                Err((-32602, format!("unknown resource URI: {}", uri)))
            }
        }
        "tools/call" => {
            let name = req
                .pointer("/params/name")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let args = req
                .pointer("/params/arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            Ok(execute_tool(name, &args))
        }
        _ => Err((-32601, format!("method not found: {}", method))),
    };

    match result {
        Ok(res) => Some(json!({ "jsonrpc": "2.0", "id": id, "result": res })),
        Err((code, msg)) => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": code, "message": msg }
        })),
    }
}

fn execute_tool(name: &str, args: &Value) -> Value {
    match name {
        "lint_design_md" => {
            let text = args
                .get("design_md")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let res = lint_design_md(text);
            let txt = format!(
                "DESIGN.md lint: {} ({} error(s), {} warning(s), specVersion={})",
                if res.valid { "VALID" } else { "INVALID" },
                res.errors.len(),
                res.warnings.len(),
                res.spec_version
            );
            json!({
                "content": [{ "type": "text", "text": txt }],
                "structuredContent": res,
                "isError": false
            })
        }
        "diff_design_md" => {
            let base = args
                .get("base_design_md")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let head = args
                .get("head_design_md")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let res = diff_design_md(base, head);
            let txt = format!(
                "DESIGN.md diff: breaking={}, +{} added, -{} removed, ~{} changed",
                res.breaking,
                res.added.len(),
                res.removed.len(),
                res.changed.len()
            );
            json!({
                "content": [{ "type": "text", "text": txt }],
                "structuredContent": res,
                "isError": false
            })
        }
        "check_static" => {
            let raw_path = args.get("path").and_then(|v| v.as_str()).unwrap_or(".");
            let path = match resolve_confined_path(raw_path, false) {
                Ok(p) => p,
                Err(msg) => {
                    return json!({
                        "content": [{ "type": "text", "text": format!("Invalid static check path: {}", msg) }],
                        "isError": true
                    });
                }
            };
            let design_md = match args.get("design_md_path").and_then(|v| v.as_str()) {
                Some(p) => match resolve_confined_path(p, true) {
                    Ok(resolved) => Some(resolved),
                    Err(msg) => {
                        return json!({
                            "content": [{ "type": "text", "text": format!("Invalid design_md_path: {}", msg) }],
                            "isError": true
                        });
                    }
                },
                None => None,
            };
            let check_colors = args
                .get("check_colors")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            let report = check_path(
                &path,
                &StaticCheckOptions {
                    design_md,
                    check_colors,
                    max_files: 1000,
                },
            );
            let txt = format!(
                "Static check on {}: {} files, {} error(s), {} warning(s) ({} ms)",
                sanitize_scalar(&report.root, 300),
                report.files_scanned,
                report.errors,
                report.warnings,
                report.elapsed_ms
            );
            json!({
                "content": [{ "type": "text", "text": txt }],
                "structuredContent": report,
                "isError": false
            })
        }
        "check_aeo" => {
            let url = args.get("url").and_then(|v| v.as_str()).unwrap_or("");
            match run_aeo_audit(url, 15) {
                Ok(report) => {
                    let txt = format!(
                        "AEO {}: {}/100 ({}) in {} ms",
                        sanitize_scalar(&report.url, 300),
                        report.score,
                        report.tier,
                        report.elapsed_ms
                    );
                    json!({
                        "content": [{ "type": "text", "text": txt }],
                        "structuredContent": report,
                        "isError": false
                    })
                }
                Err(e) => json!({
                    "content": [{ "type": "text", "text": format!("AEO check failed: {}", e) }],
                    "isError": true
                }),
            }
        }
        "scan_page" => {
            let raw_url = args.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let url = match validate_mcp_scan_url(raw_url) {
                Ok(u) => u,
                Err(msg) => {
                    return json!({
                        "content": [{ "type": "text", "text": format!("Invalid scan URL: {}", msg) }],
                        "isError": true
                    });
                }
            };
            let axes: Vec<String> = args
                .get("axes")
                .and_then(|v| v.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_else(|| vec!["design".to_string()]);
            let design_md_text = match args.get("design_md_path").and_then(|v| v.as_str()) {
                Some(p) => match read_confined_design_md(p) {
                    Ok(txt) => Some(txt),
                    Err(msg) => {
                        return json!({
                            "content": [{ "type": "text", "text": format!("Invalid design_md_path: {}", msg) }],
                            "isError": true
                        });
                    }
                },
                None => None,
            };
            let opts = BrowserScanOptions {
                include_copy: axes.iter().any(|a| a == "copy"),
                include_craft: axes.iter().any(|a| a == "craft"),
                design_md_text,
                ..Default::default()
            };
            match scan_url_cdp(&url, &opts) {
                Ok(res) => {
                    let triggered: Vec<&str> = res
                        .design
                        .patterns
                        .iter()
                        .filter(|p| p.triggered)
                        .map(|p| p.id.as_str())
                        .collect();
                    let txt = format!(
                        "{}: score={}/100 ({}, {}), flagged=[{}], {} ms (native CDP)",
                        sanitize_scalar(&res.url, 300),
                        res.score,
                        res.tier,
                        res.grade,
                        triggered.join(", "),
                        res.elapsed_ms
                    );
                    json!({
                        "content": [{ "type": "text", "text": txt }],
                        "structuredContent": res,
                        "isError": false
                    })
                }
                Err(e) => json!({
                    "content": [{ "type": "text", "text": format!("Scan could not run (this is not a Clean score): {}", e) }],
                    "isError": true
                }),
            }
        }
        "check_design_system" => {
            let raw_url = args.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let url = match validate_mcp_scan_url(raw_url) {
                Ok(u) => u,
                Err(msg) => {
                    return json!({
                        "content": [{ "type": "text", "text": format!("Invalid scan URL: {}", msg) }],
                        "isError": true
                    });
                }
            };
            let path = args.get("design_md_path").and_then(|v| v.as_str()).unwrap_or("");
            let md_text = match read_confined_design_md(path) {
                Ok(txt) => txt,
                Err(msg) => {
                    return json!({
                        "content": [{ "type": "text", "text": msg }],
                        "isError": true
                    });
                }
            };
            let opts = BrowserScanOptions {
                design_md_text: Some(md_text),
                ..Default::default()
            };
            match scan_url_cdp(&url, &opts) {
                Ok(res) => {
                    let sys = res.system.clone();
                    let summary = match &sys {
                        Some(s) => format!(
                            "DESIGN.md compliance on {}: {:?}/100 ({}, drift={:?})",
                            sanitize_scalar(&res.url, 300),
                            s.score,
                            s.tier,
                            s.drift_ids
                        ),
                        None => "No parseable DESIGN.md".to_string(),
                    };
                    json!({
                        "content": [{ "type": "text", "text": summary }],
                        "structuredContent": sys,
                        "isError": false
                    })
                }
                Err(e) => json!({
                    "content": [{ "type": "text", "text": format!("Scan could not run: {}", e) }],
                    "isError": true
                }),
            }
        }
        "extract_design_system" => {
            let raw_url = args.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let url = match validate_mcp_scan_url(raw_url) {
                Ok(u) => u,
                Err(msg) => {
                    return json!({
                        "content": [{ "type": "text", "text": format!("Invalid scan URL: {}", msg) }],
                        "isError": true
                    });
                }
            };
            let name = args.get("name").and_then(|v| v.as_str());
            let fmt = args.get("format").and_then(|v| v.as_str()).unwrap_or("design_md");
            match scan_url_cdp(&url, &BrowserScanOptions::default()) {
                Ok(res) => {
                    let obs = res.observed_system.unwrap_or(Value::Null);
                    let sys_name = name.or(if res.title.is_empty() { None } else { Some(res.title.as_str()) });
                    let design_md = generate_design_md(&obs, sys_name, Some(&url));
                    let dtcg = extract_dtcg_tokens(&obs, sys_name);
                    let text = match fmt {
                        "dtcg" => serde_json::to_string_pretty(&dtcg).unwrap_or_default(),
                        "both" => format!("{}\n\n```json\n{}\n```", design_md, serde_json::to_string_pretty(&dtcg).unwrap_or_default()),
                        _ => design_md.clone(),
                    };
                    json!({
                        "content": [{ "type": "text", "text": text }],
                        "structuredContent": { "designMd": design_md, "dtcg": dtcg },
                        "isError": false
                    })
                }
                Err(e) => json!({
                    "content": [{ "type": "text", "text": format!("Extraction scan failed: {}", e) }],
                    "isError": true
                }),
            }
        }
        "fix_prompt" => {
            let brief = args.get("brief").and_then(|v| v.as_bool()).unwrap_or(false);
            let url = args.get("url").and_then(|v| v.as_str());
            let mut patterns: Vec<String> = args
                .get("patterns")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                .unwrap_or_default();
            let mut score = None;
            let mut tier = None;
            let mut safe_url: Option<String> = None;
            if let Some(raw_u) = url {
                match validate_mcp_scan_url(raw_u) {
                    Ok(valid_u) => safe_url = Some(valid_u),
                    Err(msg) => {
                        return json!({
                            "content": [{ "type": "text", "text": format!("Invalid scan URL: {}", msg) }],
                            "isError": true
                        });
                    }
                }
            }
            if patterns.is_empty() {
                if let Some(ref u) = safe_url {
                    match scan_url_cdp(u, &BrowserScanOptions::default()) {
                        Ok(res) => {
                            score = Some(res.score);
                            tier = Some(res.tier.clone());
                            patterns = res
                                .design
                                .patterns
                                .iter()
                                .filter(|p| p.triggered)
                                .map(|p| p.id.clone())
                                .collect();
                        }
                        Err(e) => {
                            return json!({
                                "content": [{ "type": "text", "text": format!("Scan could not run (this is not a Clean score): {}", e) }],
                                "isError": true
                            });
                        }
                    }
                }
            }
            let out = if brief {
                build_avoid_list(&patterns)
            } else {
                build_fix_prompt(safe_url.as_deref(), score, tier.as_deref(), &patterns)
            };
            json!({
                "content": [{ "type": "text", "text": out.text }],
                "structuredContent": out,
                "isError": false
            })
        }
        _ => json!({
            "content": [{ "type": "text", "text": format!("Unknown tool: {}", name) }],
            "isError": true
        }),
    }
}

pub fn serve_stdio() -> i32 {
    let stdin = io::stdin();
    let mut reader = stdin.lock();
    let mut stdout = io::stdout();
    let mut raw_buf = Vec::new();
    loop {
        raw_buf.clear();
        let n = match reader
            .by_ref()
            .take((MAX_STDIO_LINE_BYTES + 1) as u64)
            .read_until(b'\n', &mut raw_buf)
        {
            Ok(0) => break,
            Ok(n) => n,
            Err(_) => break,
        };
        if n > MAX_STDIO_LINE_BYTES {
            // Drain remainder of the oversized line until newline or EOF.
            if !raw_buf.ends_with(b"\n") {
                let mut discard = Vec::new();
                while let Ok(read) = reader.by_ref().take(65536).read_until(b'\n', &mut discard) {
                    if read == 0 || discard.ends_with(b"\n") {
                        break;
                    }
                    discard.clear();
                }
            }
            let err_resp = json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": { "code": -32600, "message": "Request line exceeds 2 MiB limit" }
            });
            let _ = writeln!(stdout, "{}", err_resp);
            let _ = stdout.flush();
            continue;
        }
        let line = match std::str::from_utf8(&raw_buf) {
            Ok(s) => s.trim(),
            Err(_) => {
                let err_resp = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": "Parse error: invalid UTF-8" }
                });
                let _ = writeln!(stdout, "{}", err_resp);
                let _ = stdout.flush();
                continue;
            }
        };
        if line.is_empty() {
            continue;
        }
        match serde_json::from_str::<Value>(line) {
            Ok(req) => {
                if let Some(resp) = handle_rpc_request(&req) {
                    let _ = writeln!(stdout, "{}", resp);
                    let _ = stdout.flush();
                }
            }
            Err(_) => {
                let err_resp = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": "Parse error" }
                });
                let _ = writeln!(stdout, "{}", err_resp);
                let _ = stdout.flush();
            }
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_initialize_tools_list_and_lint_roundtrip() {
        let init = handle_rpc_request(&json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {}
        }))
        .unwrap();
        assert_eq!(init["result"]["serverInfo"]["name"], "slop-detect-native");

        let list = handle_rpc_request(&json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list"
        }))
        .unwrap();
        let tools = list["result"]["tools"].as_array().unwrap();
        assert!(tools.len() >= 5);

        let call = handle_rpc_request(&json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "lint_design_md",
                "arguments": {
                    "design_md": "---\nname: Demo\nspecVersion: alpha\ncolors:\n  bg: \"#F4F5F2\"\n  ink: \"#181815\"\ncomponents:\n  card:\n    backgroundColor: \"{colors.bg}\"\n    textColor: \"{colors.ink}\"\n---\n"
                }
            }
        }))
        .unwrap();
        assert_eq!(call["result"]["structuredContent"]["valid"], true);
    }

    #[test]
    fn mcp_rejects_path_escape_and_metadata_url() {
        let esc = handle_rpc_request(&json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "check_static",
                "arguments": { "path": "/etc/passwd" }
            }
        }))
        .unwrap();
        assert_eq!(esc["result"]["isError"], true);

        let meta = handle_rpc_request(&json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "scan_page",
                "arguments": { "url": "http://169.254.169.254/latest/meta-data/" }
            }
        }))
        .unwrap();
        assert_eq!(meta["result"]["isError"], true);
    }
}
