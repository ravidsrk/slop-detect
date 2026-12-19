//! Native Rust HTTP/TLS AEO eligibility runner (zero Node, zero Chromium).

use serde::{Deserialize, Serialize};
use slop_core::aeo::{
    detect_prompt_injection, evaluate_robots_txt, parse_preview_directives, strip_html_to_text,
    validate_llms_txt, LlmsTxtValidation, PreviewDirectivesResult, RobotsEvalResult,
};
use slop_core::{AEO_SCANNER_USER_AGENT, DEFINITIONS_VERSION, SCAN_SCHEMA_VERSION};
use std::collections::HashMap;
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, ToSocketAddrs};
use std::time::{Duration, Instant};
use thiserror::Error;
use url::Url;

const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;

#[derive(Debug, Error)]
pub enum AeoError {
    #[error("invalid URL: {0}")]
    InvalidUrl(#[from] url::ParseError),
    #[error("unsupported scheme '{0}' (AEO checks require http:// or https://)")]
    UnsupportedScheme(String),
    #[error("disallowed target URL: {0}")]
    BlockedUrl(String),
}

fn is_disallowed_ipv4(ip: Ipv4Addr, allow_loopback: bool) -> bool {
    if ip.is_loopback() {
        return !allow_loopback;
    }
    let o = ip.octets();
    ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || o[0] == 0
        // CGNAT 100.64.0.0/10
        || (o[0] == 100 && (o[1] & 0b1100_0000) == 64)
        // Benchmarking 198.18.0.0/15
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
        // Reserved 240.0.0.0/4
        || o[0] >= 240
}

fn is_disallowed_ipv6(ip: Ipv6Addr, allow_loopback: bool) -> bool {
    if ip.is_loopback() {
        return !allow_loopback;
    }
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_disallowed_ipv4(v4, allow_loopback);
    }
    let seg = ip.segments();
    ip.is_unspecified()
        || ip.is_multicast()
        // ULA fc00::/7
        || (seg[0] & 0xfe00) == 0xfc00
        // Link-local fe80::/10
        || (seg[0] & 0xffc0) == 0xfe80
        // Site-local fec0::/10
        || (seg[0] & 0xffc0) == 0xfec0
        // Teredo 2001:0000::/32
        || (seg[0] == 0x2001 && seg[1] == 0x0000)
        // NAT64 well-known prefix 64:ff9b::/96
        || (seg[0] == 0x0064 && seg[1] == 0xff9b)
}

fn is_disallowed_ip(ip: IpAddr, allow_loopback: bool) -> bool {
    match ip {
        IpAddr::V4(v4) => is_disallowed_ipv4(v4, allow_loopback),
        IpAddr::V6(v6) => is_disallowed_ipv6(v6, allow_loopback),
    }
}

pub fn validate_aeo_url(parsed: &Url, allow_loopback: bool) -> Result<(), AeoError> {
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(AeoError::UnsupportedScheme(parsed.scheme().to_string()));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AeoError::BlockedUrl(
            "URLs with embedded credentials are not allowed".to_string(),
        ));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| AeoError::BlockedUrl("missing hostname".to_string()))?;
    let norm = host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if norm.is_empty() {
        return Err(AeoError::BlockedUrl("empty hostname".to_string()));
    }
    if matches!(
        norm.as_str(),
        "metadata.google.internal" | "metadata.goog" | "metadata"
    ) || norm.ends_with(".local")
        || norm.ends_with(".internal")
        || norm.ends_with(".arpa")
        || (norm.ends_with(".localhost") && !allow_loopback)
    {
        return Err(AeoError::BlockedUrl(format!(
            "private or internal host '{}' is not allowed",
            norm
        )));
    }
    if norm == "localhost" {
        if allow_loopback {
            return Ok(());
        }
        return Err(AeoError::BlockedUrl(
            "loopback host 'localhost' is not allowed".to_string(),
        ));
    }
    if let Ok(ip) = norm.parse::<IpAddr>() {
        if is_disallowed_ip(ip, allow_loopback) {
            return Err(AeoError::BlockedUrl(format!(
                "private, loopback, or reserved IP '{}' is not allowed",
                ip
            )));
        }
        return Ok(());
    }
    if !norm.contains('.') {
        return Err(AeoError::BlockedUrl(format!(
            "single-label host '{}' is not allowed",
            norm
        )));
    }
    let port = parsed.port_or_known_default().unwrap_or(80);
    if let Ok(addrs) = (norm.as_str(), port).to_socket_addrs() {
        for addr in addrs {
            if is_disallowed_ip(addr.ip(), allow_loopback) {
                return Err(AeoError::BlockedUrl(format!(
                    "host '{}' resolved to disallowed IP {}",
                    norm,
                    addr.ip()
                )));
            }
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AeoCheckRow {
    pub id: String,
    pub weight: u32,
    pub status: String,
    pub earned: f64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AeoReport {
    pub schema_version: u32,
    pub definitions_version: String,
    pub axis: String,
    pub url: String,
    pub score: u32,
    pub tier: String,
    pub elapsed_ms: u128,
    pub checks: Vec<AeoCheckRow>,
    pub robots: RobotsEvalResult,
    pub preview: PreviewDirectivesResult,
    pub llms: LlmsTxtValidation,
    pub server_word_count: usize,
}

struct HttpReply {
    status: u16,
    content_type: String,
    headers: HashMap<String, String>,
    body: String,
    error: Option<String>,
}

fn fetch_capped(
    agent: &ureq::Agent,
    target: &str,
    accept: &str,
    allow_loopback: bool,
) -> HttpReply {
    let mut current = match Url::parse(target) {
        Ok(u) => u,
        Err(e) => {
            return HttpReply {
                status: 0,
                content_type: String::new(),
                headers: HashMap::new(),
                body: String::new(),
                error: Some(format!("invalid URL: {}", e)),
            };
        }
    };

    for hop in 0..=MAX_REDIRECTS {
        if let Err(e) = validate_aeo_url(&current, allow_loopback) {
            return HttpReply {
                status: 0,
                content_type: String::new(),
                headers: HashMap::new(),
                body: String::new(),
                error: Some(e.to_string()),
            };
        }

        let req = agent
            .get(current.as_str())
            .set("User-Agent", AEO_SCANNER_USER_AGENT)
            .set("Accept", accept);

        let reply = match req.call() {
            Ok(resp) => read_reply(resp),
            Err(ureq::Error::Status(_code, resp)) => read_reply(resp),
            Err(e) => {
                return HttpReply {
                    status: 0,
                    content_type: String::new(),
                    headers: HashMap::new(),
                    body: String::new(),
                    error: Some(e.to_string()),
                };
            }
        };

        if matches!(reply.status, 301 | 302 | 303 | 307 | 308) {
            if hop == MAX_REDIRECTS {
                return HttpReply {
                    status: reply.status,
                    content_type: reply.content_type,
                    headers: reply.headers,
                    body: String::new(),
                    error: Some("too many redirects".to_string()),
                };
            }
            let Some(loc) = reply.headers.get("location") else {
                return reply;
            };
            match current.join(loc.trim()) {
                Ok(next) => {
                    current = next;
                    continue;
                }
                Err(e) => {
                    return HttpReply {
                        status: reply.status,
                        content_type: reply.content_type,
                        headers: reply.headers,
                        body: String::new(),
                        error: Some(format!("invalid redirect target: {}", e)),
                    };
                }
            }
        }

        return reply;
    }

    HttpReply {
        status: 0,
        content_type: String::new(),
        headers: HashMap::new(),
        body: String::new(),
        error: Some("redirect loop".to_string()),
    }
}

fn read_reply(resp: ureq::Response) -> HttpReply {
    let status = resp.status();
    let content_type = resp.content_type().to_string();
    let mut headers = HashMap::new();
    for name in resp.headers_names() {
        if let Some(val) = resp.header(&name) {
            headers.insert(name.to_ascii_lowercase(), val.to_string());
        }
    }
    let mut buf = Vec::new();
    let _ = resp
        .into_reader()
        .take(MAX_BODY_BYTES as u64)
        .read_to_end(&mut buf);
    let body = String::from_utf8_lossy(&buf).to_string();
    HttpReply {
        status,
        content_type,
        headers,
        body,
        error: None,
    }
}

fn to_markdown_url(parsed: &Url) -> String {
    let mut u = parsed.clone();
    let p = u.path().trim_end_matches('/');
    if !p.ends_with(".md") {
        let next = if p.is_empty() {
            "/index.md".to_string()
        } else {
            format!("{}.md", p)
        };
        u.set_path(&next);
    }
    u.to_string()
}

pub fn run_aeo_audit(raw_url: &str, timeout_secs: u64) -> Result<AeoReport, AeoError> {
    let started = Instant::now();
    let parsed = Url::parse(raw_url)?;
    let allow_loopback = std::env::var("SLOP_AEO_ALLOW_LOOPBACK").as_deref() == Ok("1");
    validate_aeo_url(&parsed, allow_loopback)?;

    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(timeout_secs.min(10)))
        .timeout_read(Duration::from_secs(timeout_secs))
        .redirects(0)
        .build();

    let html_reply = fetch_capped(
        &agent,
        parsed.as_str(),
        "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        allow_loopback,
    );

    let mut robots_url = parsed.clone();
    robots_url.set_path("/robots.txt");
    robots_url.set_query(None);
    robots_url.set_fragment(None);
    let robots_reply = fetch_capped(&agent, robots_url.as_str(), "text/plain,*/*", allow_loopback);

    let mut llms_url = parsed.clone();
    llms_url.set_path("/llms.txt");
    llms_url.set_query(None);
    llms_url.set_fragment(None);
    let llms_reply = fetch_capped(
        &agent,
        llms_url.as_str(),
        "text/markdown,text/plain,*/*",
        allow_loopback,
    );

    let md_negotiated = fetch_capped(
        &agent,
        parsed.as_str(),
        "text/markdown,text/plain;q=0.9",
        allow_loopback,
    );
    let md_route_url = to_markdown_url(&parsed);
    let md_route = fetch_capped(
        &agent,
        &md_route_url,
        "text/markdown,text/plain,*/*",
        allow_loopback,
    );

    let reachable = html_reply.error.is_none() && (200..300).contains(&html_reply.status);
    let lower_body = html_reply.body.to_ascii_lowercase();
    let edge_blocked = html_reply.error.is_some()
        || matches!(html_reply.status, 403 | 429 | 503)
        || lower_body.contains("just a moment...")
        || lower_body.contains("attention required! | cloudflare");

    let path_and_query = match parsed.query() {
        Some(q) => format!("{}?{}", parsed.path(), q),
        None => parsed.path().to_string(),
    };
    let robots = evaluate_robots_txt(
        &robots_reply.body,
        &path_and_query,
        robots_reply.status,
        &robots_reply.content_type,
        robots_reply.error.is_some(),
    );

    let preview = parse_preview_directives(&html_reply.headers, &html_reply.body);

    let plain_text = strip_html_to_text(&html_reply.body);
    let server_word_count = plain_text.split_whitespace().count();
    let has_server_text = reachable && server_word_count >= 40;

    let is_valid_md = |r: &HttpReply| {
        r.error.is_none()
            && (200..300).contains(&r.status)
            && !r.content_type.to_ascii_lowercase().contains("text/html")
            && !r.body.trim().to_ascii_lowercase().starts_with("<!doctype html")
            && !r.body.trim().to_ascii_lowercase().starts_with("<html")
            && r.body.trim().len() >= 40
    };
    let has_md_negotiated = is_valid_md(&md_negotiated);
    let has_md_route = is_valid_md(&md_route);
    let has_md_twin = has_md_negotiated || has_md_route;

    let has_link_alternate = html_reply
        .headers
        .get("link")
        .is_some_and(|l| l.to_ascii_lowercase().contains("text/markdown"))
        || (lower_body.contains("rel=\"alternate\"") && lower_body.contains("text/markdown"));

    let llms = if llms_reply.error.is_none() && (200..300).contains(&llms_reply.status) {
        validate_llms_txt(&llms_reply.body, &llms_reply.content_type)
    } else {
        LlmsTxtValidation {
            valid: false,
            has_h1: false,
            link_count: 0,
        }
    };

    let vary_ok = !has_md_negotiated
        || html_reply
            .headers
            .get("vary")
            .is_some_and(|v| v.to_ascii_lowercase().contains("accept"));

    let pi_hits = detect_prompt_injection(&html_reply.body);

    let mut checks = Vec::new();
    let mut push = |id: &str, weight: u32, status: &str, earned: f64, msg: String| {
        checks.push(AeoCheckRow {
            id: id.to_string(),
            weight,
            status: status.to_string(),
            earned,
            message: msg,
        });
    };

    push(
        "html.reachable",
        10,
        if reachable { "pass" } else { "fail" },
        if reachable { 10.0 } else { 0.0 },
        if reachable {
            format!("HTTP {} OK", html_reply.status)
        } else {
            format!(
                "Unreachable (status {}, {:?})",
                html_reply.status, html_reply.error
            )
        },
    );
    push(
        "edge.access",
        20,
        if !edge_blocked { "pass" } else { "fail" },
        if !edge_blocked { 20.0 } else { 0.0 },
        if !edge_blocked {
            "No edge WAF challenge or bot block detected".to_string()
        } else {
            format!("Edge blocked or challenged automated fetch (HTTP {})", html_reply.status)
        },
    );
    push(
        "robots.searchAllowed",
        20,
        if robots.search_allowed { "pass" } else { "fail" },
        if robots.search_allowed { 20.0 } else { 0.0 },
        if robots.search_allowed {
            "robots.txt allows AI search crawlers".to_string()
        } else {
            format!("Search crawlers blocked: {}", robots.search_blocked.join(", "))
        },
    );
    push(
        "html.indexable",
        12,
        if !reachable {
            "na"
        } else if !preview.global_noindex {
            "pass"
        } else {
            "fail"
        },
        if reachable && !preview.global_noindex {
            12.0
        } else {
            0.0
        },
        if !reachable {
            "HTML not reachable — skipped".to_string()
        } else if !preview.global_noindex {
            "No global noindex directive".to_string()
        } else {
            "Page emits global noindex/none directive".to_string()
        },
    );
    push(
        "ai.previewControls",
        8,
        if !reachable { "na" } else { &preview.status },
        if reachable { preview.earned_weight } else { 0.0 },
        if !reachable {
            "HTML not reachable — skipped".to_string()
        } else {
            format!(
                "google={} bing={} apple={}",
                preview.google_status, preview.bing_status, preview.apple_status
            )
        },
    );
    push(
        "html.serverTextCoverage",
        15,
        if !reachable {
            "na"
        } else if has_server_text {
            "pass"
        } else {
            "fail"
        },
        if has_server_text { 15.0 } else { 0.0 },
        if !reachable {
            "HTML not reachable — skipped".to_string()
        } else {
            format!("{} visible words in server-rendered HTML", server_word_count)
        },
    );
    push(
        "md.twin",
        6,
        if !reachable {
            "na"
        } else if has_md_twin {
            "pass"
        } else {
            "fail"
        },
        if reachable && has_md_twin { 6.0 } else { 0.0 },
        if !reachable {
            "HTML not reachable — skipped".to_string()
        } else if has_md_negotiated {
            "Valid Markdown twin served via Accept: text/markdown".to_string()
        } else if has_md_route {
            format!("Valid Markdown twin served at {}", md_route_url)
        } else {
            "No Markdown twin detected".to_string()
        },
    );
    push(
        "html.linkAlternate",
        3,
        if !reachable {
            "na"
        } else if has_link_alternate {
            "pass"
        } else {
            "fail"
        },
        if reachable && has_link_alternate {
            3.0
        } else {
            0.0
        },
        if !reachable {
            "HTML not reachable — skipped".to_string()
        } else if has_link_alternate {
            "HTML/headers advertise rel=alternate text/markdown".to_string()
        } else {
            "No rel=alternate text/markdown link advertised".to_string()
        },
    );
    let llms_is_missing_or_html = llms_reply.error.is_some()
        || matches!(llms_reply.status, 404 | 410)
        || ((200..300).contains(&llms_reply.status)
            && (llms_reply
                .content_type
                .to_ascii_lowercase()
                .contains("text/html")
                || llms_reply
                    .body
                    .trim_start()
                    .to_ascii_lowercase()
                    .starts_with("<!doctype html")
                || llms_reply
                    .body
                    .trim_start()
                    .to_ascii_lowercase()
                    .starts_with("<html")));
    let (llms_status, llms_earned, llms_msg) = if llms.valid {
        ("pass", 2.0, format!("Valid /llms.txt ({} links)", llms.link_count))
    } else if llms_is_missing_or_html {
        ("na", 0.0, "no /llms.txt at site root (optional)".to_string())
    } else {
        ("fail", 0.0, "Invalid /llms.txt".to_string())
    };
    push("site.llmsTxt", 2, llms_status, llms_earned, llms_msg);
    let (vary_status, vary_earned, vary_msg) = if !reachable {
        ("na", 0.0, "HTML not reachable — skipped".to_string())
    } else if !has_md_negotiated {
        (
            "na",
            0.0,
            "Site does not negotiate markdown — Vary: Accept not applicable".to_string(),
        )
    } else if vary_ok {
        ("pass", 4.0, "Vary: Accept header satisfied".to_string())
    } else {
        (
            "fail",
            0.0,
            "Content-negotiated response missing Vary: Accept".to_string(),
        )
    };
    push("html.vary", 4, vary_status, vary_earned, vary_msg);
    push(
        "ai.manipulation",
        0,
        if pi_hits.is_empty() { "pass" } else { "review" },
        0.0,
        if pi_hits.is_empty() {
            "No prompt-injection directives detected".to_string()
        } else {
            format!("Detected suspicious instruction phrases: {}", pi_hits.join("; "))
        },
    );

    // 12. agent.operability (0, review)
    let empty_buttons = lower_body.matches("<button></button>").count();
    push(
        "agent.operability",
        0,
        if empty_buttons == 0 { "pass" } else { "review" },
        0.0,
        if empty_buttons == 0 {
            "No unlabelled empty button controls detected in server HTML".to_string()
        } else {
            format!("Found {} empty <button></button> control(s) without accessible labels", empty_buttons)
        },
    );

    // 13. agent.discovery (0, review)
    let mut agent_card_url = parsed.clone();
    agent_card_url.set_path("/.well-known/agent.json");
    agent_card_url.set_query(None);
    agent_card_url.set_fragment(None);
    let agent_card_reply = fetch_capped(
        &agent,
        agent_card_url.as_str(),
        "application/json,*/*",
        allow_loopback,
    );
    let has_agent_card = agent_card_reply.error.is_none()
        && (200..300).contains(&agent_card_reply.status)
        && agent_card_reply.body.trim_start().starts_with('{');
    let has_discovery = has_agent_card || lower_body.contains("mcp") || lower_body.contains("openapi.json");
    push(
        "agent.discovery",
        0,
        if has_discovery { "pass" } else { "review" },
        0.0,
        if has_agent_card {
            "Published /.well-known/agent.json discovery card".to_string()
        } else if has_discovery {
            "Discovery links detected in HTML".to_string()
        } else {
            "No /.well-known/agent.json or agent discovery metadata detected".to_string()
        },
    );

    // 14. ai.usagePolicy (0, review)
    let has_usage_policy = html_reply.headers.contains_key("content-usage")
        || html_reply.headers.contains_key("content-signal")
        || html_reply.headers.contains_key("tdm-reservation")
        || lower_body.contains("tdm-reservation");
    push(
        "ai.usagePolicy",
        0,
        if has_usage_policy { "pass" } else { "review" },
        0.0,
        if has_usage_policy {
            "Machine-readable AI usage policy header/meta declared".to_string()
        } else {
            "No AIPREF Content-Usage, Content-Signal, or TDMRep directive declared".to_string()
        },
    );

    // 15. content.dates (0, review)
    let has_dates = lower_body.contains("datepublished")
        || lower_body.contains("datemodified")
        || lower_body.contains("article:published_time")
        || lower_body.contains("<time");
    push(
        "content.dates",
        0,
        if has_dates { "pass" } else { "review" },
        0.0,
        if has_dates {
            "Machine-readable publication/modification date metadata present".to_string()
        } else {
            "No machine-readable publication or modification date metadata found".to_string()
        },
    );

    // 16. jsonld.hygiene (0, review)
    let mut jsonld_blocks = 0usize;
    let mut jsonld_valid = 0usize;
    let mut cursor = html_reply.body.as_str();
    while let Some(start) = cursor.to_ascii_lowercase().find("application/ld+json") {
        let after = &cursor[start..];
        let Some(gt) = after.find('>') else { break };
        let body_start = &after[gt + 1..];
        let Some(end) = body_start.to_ascii_lowercase().find("</script>") else {
            break;
        };
        let block = body_start[..end].trim();
        jsonld_blocks += 1;
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(block) {
            if v.get("@context").is_some() && v.get("@type").is_some() {
                jsonld_valid += 1;
            }
        }
        cursor = &body_start[end + 9..];
    }
    push(
        "jsonld.hygiene",
        0,
        if jsonld_blocks == 0 || jsonld_valid == jsonld_blocks {
            "pass"
        } else {
            "review"
        },
        0.0,
        if jsonld_blocks == 0 {
            "No JSON-LD blocks present".to_string()
        } else {
            format!("{}/{} JSON-LD blocks valid with @context and @type", jsonld_valid, jsonld_blocks)
        },
    );

    // Dynamic denominator (FIX-18): exclude 'na', 'unknown', 'info', 'review', and weight-0 checks.
    // Cap unreachable/5xx pages in the Restricted band (<= 25) so permissive /robots.txt
    // never promotes a dead target to Partially Eligible.
    let applicable: f64 = checks
        .iter()
        .filter(|c| {
            c.weight > 0
                && !matches!(c.status.as_str(), "na" | "unknown" | "info" | "review")
        })
        .map(|c| c.weight as f64)
        .sum();
    let earned: f64 = checks
        .iter()
        .filter(|c| {
            c.weight > 0
                && !matches!(c.status.as_str(), "na" | "unknown" | "info" | "review")
        })
        .map(|c| c.earned)
        .sum();
    let raw_score = if applicable > 0.0 {
        ((earned / applicable) * 100.0).round().clamp(0.0, 100.0) as u32
    } else {
        0
    };
    let score = if reachable {
        raw_score
    } else {
        raw_score.min(25)
    };
    let tier = if score >= 80 {
        "Eligible"
    } else if score >= 50 {
        "Partially Eligible"
    } else {
        "Restricted"
    }
    .to_string();

    Ok(AeoReport {
        schema_version: SCAN_SCHEMA_VERSION,
        definitions_version: DEFINITIONS_VERSION.to_string(),
        axis: "aeo".to_string(),
        url: raw_url.to_string(),
        score,
        tier,
        elapsed_ms: started.elapsed().as_millis(),
        checks,
        robots,
        preview,
        llms,
        server_word_count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssrf_validator_rejects_private_metadata_and_teredo() {
        for bad in [
            "http://169.254.169.254/latest/meta-data/",
            "http://127.0.0.1:8080/",
            "http://[::1]/",
            "http://10.0.0.1/",
            "http://100.64.0.1/",
            "http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/",
            "http://[::ffff:169.254.169.254]/",
            "http://user:pass@example.com/",
            "http://metadata.google.internal/",
            "http://intranet/",
        ] {
            let u = Url::parse(bad).unwrap();
            assert!(
                validate_aeo_url(&u, false).is_err(),
                "expected SSRF rejection for {bad}"
            );
        }
        let local = Url::parse("http://127.0.0.1:3000/").unwrap();
        assert!(validate_aeo_url(&local, true).is_ok());
    }
}
