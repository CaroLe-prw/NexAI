use serde::Serialize;

pub const DEFAULT_CODE_SUBJECT: &str = "{{site_name}} 注册验证码";
pub const DEFAULT_CODE_BODY: &str = "<p>你的注册验证码是：</p><p style=\"font-size:24px;font-weight:600;letter-spacing:4px\">{{code}}</p><p>验证码 {{minutes}} 分钟内有效。如非本人操作请忽略本邮件。</p>";
pub const DEFAULT_RESET_SUBJECT: &str = "{{site_name}} 重置密码";
pub const DEFAULT_RESET_BODY: &str = "<p>你正在重置 {{site_name}} 密码，请在 {{minutes}} 分钟内点击下方链接设置新密码：</p><p><a href=\"{{reset_link}}\">{{reset_link}}</a></p><p>如非本人操作请忽略本邮件。</p>";

#[derive(Debug, Clone, Serialize)]
pub struct TemplateDefaults {
    pub code_subject: &'static str,
    pub code_body: &'static str,
    pub reset_subject: &'static str,
    pub reset_body: &'static str,
}

pub fn defaults() -> TemplateDefaults {
    TemplateDefaults {
        code_subject: DEFAULT_CODE_SUBJECT,
        code_body: DEFAULT_CODE_BODY,
        reset_subject: DEFAULT_RESET_SUBJECT,
        reset_body: DEFAULT_RESET_BODY,
    }
}

#[derive(Debug, Clone)]
pub struct MailTemplates {
    pub code_subject: String,
    pub code_body: String,
    pub reset_subject: String,
    pub reset_body: String,
}

impl MailTemplates {
    pub fn from_row(
        code_subject: Option<String>,
        code_body: Option<String>,
        reset_subject: Option<String>,
        reset_body: Option<String>,
    ) -> Self {
        Self {
            code_subject: code_subject.unwrap_or_else(|| DEFAULT_CODE_SUBJECT.to_owned()),
            code_body: code_body.unwrap_or_else(|| DEFAULT_CODE_BODY.to_owned()),
            reset_subject: reset_subject.unwrap_or_else(|| DEFAULT_RESET_SUBJECT.to_owned()),
            reset_body: reset_body.unwrap_or_else(|| DEFAULT_RESET_BODY.to_owned()),
        }
    }
}

pub fn render(template: &str, vars: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let Some(end) = after.find("}}") else {
            out.push_str(&rest[start..]);
            return out;
        };
        let name = after[..end].trim();
        if let Some((_, value)) = vars.iter().find(|(key, _)| *key == name) {
            out.push_str(value);
        } else {
            out.push_str(&rest[start..start + 2 + end + 2]);
        }
        rest = &after[end + 2..];
    }
    out.push_str(rest);
    out
}

pub fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            other => out.push(other),
        }
    }
    out
}

pub fn html_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut chars = html.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '<' {
            let mut tag = String::new();
            for next in chars.by_ref() {
                if next == '>' {
                    break;
                }
                tag.push(next);
            }
            let lower = tag.trim().to_ascii_lowercase();
            if lower == "br"
                || lower == "br/"
                || lower == "br /"
                || lower == "/p"
                || lower == "/div"
                || lower == "/li"
            {
                out.push('\n');
            }
            continue;
        }
        out.push(ch);
    }
    out.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn render_replaces_known_variables_and_keeps_unknown() {
        let out = render(
            "{{ site_name }} code {{code}} {{unknown}} {{code}}",
            &[("site_name", "GoLLM"), ("code", "123456")],
        );
        assert_eq!(out, "GoLLM code 123456 {{unknown}} 123456");
    }

    #[test]
    fn render_handles_unclosed_placeholder() {
        assert_eq!(render("abc {{code", &[("code", "1")]), "abc {{code");
    }

    #[test]
    fn html_to_text_keeps_readable_lines() {
        let text = html_to_text("<p>hello <b>world</b></p><p>line<br/>two</p>");
        assert_eq!(text, "hello world\nline\ntwo");
    }

    #[test]
    fn escape_html_escapes_special_chars() {
        assert_eq!(
            escape_html("<a href=\"x\">'&"),
            "&lt;a href=&quot;x&quot;&gt;&#39;&amp;"
        );
    }
}
