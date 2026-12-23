/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// Escaping: text for HTML and XML, and JSON for a <script>.

export function escapeHtml(s) {
  return String(s == null ? '' : s).replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c]
  );
}

export function escapeXml(s) {
  return String(s == null ? '' : s).replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&apos;',
      })[c]
  );
}

// Serialize a value as JSON that is safe to embed inside an HTML <script> — both
// inline JS (`const x = ${jsonForScript(v)}`) and JSON-LD blocks. JSON.stringify
// does NOT escape `<`, so a value containing `</script>` (or `<!--`) would break
// out of the element and become live markup. Escaping `<`/`>`/`&` to their \u
// forms (still valid JSON and JS) closes that, plus the U+2028 / U+2029 JS line
// separators (legal in JSON strings but not in JS source).
const LINE_SEP = new RegExp(String.fromCharCode(0x2028), 'g');
const PARA_SEP = new RegExp(String.fromCharCode(0x2029), 'g');
export function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(LINE_SEP, '\\u2028')
    .replace(PARA_SEP, '\\u2029');
}
