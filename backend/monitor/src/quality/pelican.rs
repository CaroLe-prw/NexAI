use roxmltree::{Document, Node, ParsingOptions};

use super::random_below;

pub const SCENES: [&str; 8] = [
    "清晨的海边木栈道",
    "落叶纷飞的秋日林道",
    "开满野花的春日草坡",
    "雨后泛着水光的湿地",
    "晚霞下的乡间公路",
    "有风车的湖畔小路",
    "椰林环绕的热带海岛",
    "积雪覆盖的山谷",
];
const MIN_ELEMENTS: usize = 15;
const ANIMATION_ELEMENTS: [&str; 4] = ["animate", "animatetransform", "animatemotion", "set"];
const FORBIDDEN_ELEMENTS: [&str; 7] = [
    "script",
    "foreignobject",
    "iframe",
    "image",
    "object",
    "embed",
    "audio",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PelicanTask {
    pub scene: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PelicanGrade {
    pub svg: Option<String>,
    pub elements: Option<i32>,
    pub reasons: Vec<String>,
}

impl PelicanTask {
    pub fn random() -> Self {
        Self {
            scene: SCENES[random_below(SCENES.len() as u32) as usize],
        }
    }

    pub fn prompt(&self, nonce: &str) -> String {
        format!(
            "请用一个独立的 SVG 画出一只正在骑自行车的鹈鹕，并做成可以循环播放的动画。\n\
             要求：鹈鹕有醒目的橙色长嘴和喉囊，蹼足踩在踏板上；自行车有两个车轮、车架、车把和曲柄踏板，车轮持续转动；构图完整，配色明快。\n\
             场景：{scene}，请为这个场景单独构图。\n\
             在画面右下角用 <text> 元素写出本次校验码：{nonce}\n\
             只输出 SVG 代码本身，可以使用内联 CSS 或 SMIL 动画；不要输出 HTML、JavaScript、外部图片或外部字体。",
            scene = self.scene,
        )
    }
}

pub fn grade(output: &str, nonce: &str, truncated: bool) -> PelicanGrade {
    let mut grade = PelicanGrade::default();
    if truncated {
        grade.reasons.push("回答被截断，SVG 不完整".to_owned());
    }
    let Some(svg) = extract_svg(output) else {
        grade.reasons.push("未输出 SVG".to_owned());
        return grade;
    };
    let options = ParsingOptions {
        allow_dtd: false,
        ..ParsingOptions::default()
    };
    let document = match Document::parse_with_options(svg, options) {
        Ok(document) => document,
        Err(error) => {
            grade.reasons.push(format!("SVG 无法解析：{error}"));
            return grade;
        }
    };
    let root = document.root_element();
    if !root.tag_name().name().eq_ignore_ascii_case("svg") {
        grade.reasons.push("根元素不是 <svg>".to_owned());
        return grade;
    }

    let elements: Vec<Node> = root.descendants().filter(Node::is_element).collect();
    let mut unsafe_reasons: Vec<String> = Vec::new();
    let mut has_animation = false;
    let mut has_nonce = false;
    let mut style_text = String::new();
    let nonce_upper = nonce.to_ascii_uppercase();

    for node in &elements {
        let name = node.tag_name().name().to_ascii_lowercase();
        if FORBIDDEN_ELEMENTS.contains(&name.as_str()) {
            unsafe_reasons.push(format!("包含不允许的 <{}> 元素", node.tag_name().name()));
        }
        if ANIMATION_ELEMENTS.contains(&name.as_str()) {
            has_animation = true;
        }
        if name == "style" {
            style_text.push_str(&node_text(node));
        }
        if name == "text" && node_text(node).to_ascii_uppercase().contains(&nonce_upper) {
            has_nonce = true;
        }
        for attr in node.attributes() {
            let attr_name = attr.name().to_ascii_lowercase();
            let value = attr.value();
            if attr_name.starts_with("on") {
                unsafe_reasons.push(format!("包含事件属性 {}", attr.name()));
            } else if attr_name == "href" && !value.trim_start().starts_with('#') {
                unsafe_reasons.push("引用了外部资源".to_owned());
            } else if attr_name == "style" {
                style_text.push_str(value);
                style_text.push('\n');
            } else if has_external_reference(value) {
                unsafe_reasons.push("引用了外部资源".to_owned());
            }
        }
    }
    if has_external_reference(&style_text) || style_text.to_ascii_lowercase().contains("@import") {
        unsafe_reasons.push("样式中引用了外部资源".to_owned());
    }
    let style_lower = style_text.to_ascii_lowercase();
    if style_lower.contains("@keyframes") && style_lower.contains("animation") {
        has_animation = true;
    }

    let count = elements.len();
    grade.elements = i32::try_from(count).ok();
    if !has_animation {
        grade.reasons.push("没有动画".to_owned());
    }
    if !has_nonce {
        grade
            .reasons
            .push("画面中缺少本次校验码，可能是缓存或预置答案".to_owned());
    }
    if count < MIN_ELEMENTS {
        grade
            .reasons
            .push(format!("图形过于简单（仅 {count} 个元素）"));
    }
    unsafe_reasons.dedup();
    if unsafe_reasons.is_empty() {
        grade.svg = Some(svg.to_owned());
    } else {
        grade.reasons.extend(unsafe_reasons);
    }
    grade
}

fn extract_svg(output: &str) -> Option<&str> {
    let lower = output.to_ascii_lowercase();
    let start = lower.find("<svg")?;
    let end = lower.rfind("</svg>")? + "</svg>".len();
    (end > start).then(|| &output[start..end])
}

fn node_text(node: &Node) -> String {
    node.descendants()
        .filter(Node::is_text)
        .filter_map(|n| n.text())
        .collect()
}

fn has_external_reference(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    if lower.contains("javascript:") {
        return true;
    }
    lower.match_indices("url(").any(|(index, _)| {
        let rest = lower[index + 4..].trim_start_matches([' ', '\'', '"']);
        !rest.starts_with('#')
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pelican_svg(nonce: &str, extra: &str) -> String {
        let shapes: String = (0..16)
            .map(|i| format!("<circle cx=\"{i}\" cy=\"10\" r=\"2\" fill=\"url(#g)\"/>"))
            .collect();
        format!(
            "好的：\n```svg\n<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 100 100\">\
             <defs><linearGradient id=\"g\"/></defs>{shapes}\
             <g><animateTransform attributeName=\"transform\" type=\"rotate\" dur=\"1s\" repeatCount=\"indefinite\"/></g>\
             <text x=\"90\" y=\"95\"><tspan>{nonce}</tspan></text>{extra}</svg>\n```"
        )
    }

    #[test]
    fn valid_pelican_passes() {
        let grade = grade(&pelican_svg("AB12CD34", ""), "AB12CD34", false);
        assert!(grade.reasons.is_empty(), "{:?}", grade.reasons);
        assert!(grade.svg.as_deref().unwrap().starts_with("<svg"));
        assert!(grade.elements.unwrap() >= 16);
    }

    #[test]
    fn css_keyframes_count_as_animation() {
        let svg = pelican_svg("N1", "").replace(
            "<g><animateTransform attributeName=\"transform\" type=\"rotate\" dur=\"1s\" repeatCount=\"indefinite\"/></g>",
            "<style>@keyframes spin { to { transform: rotate(360deg) } } .w { animation: spin 1s infinite }</style>",
        );
        assert!(grade(&svg, "N1", false).reasons.is_empty());
    }

    #[test]
    fn missing_nonce_and_animation() {
        let svg = pelican_svg("OTHER", "").replace("animateTransform", "g");
        let grade = grade(&svg, "AB12CD34", false);
        assert!(grade.reasons.iter().any(|r| r.contains("校验码")));
        assert!(grade.reasons.iter().any(|r| r.contains("没有动画")));
    }

    #[test]
    fn unsafe_svg_is_not_stored() {
        let grade = grade(
            &pelican_svg(
                "N1",
                "<script>alert(1)</script><image href=\"https://x.test/a.png\"/>",
            ),
            "N1",
            false,
        );
        assert!(grade.svg.is_none());
        assert!(grade.reasons.iter().any(|r| r.contains("<script>")));
        assert!(grade.reasons.iter().any(|r| r.contains("外部资源")));
        let styled = grade_style("@import url(https://x.test/a.css);");
        assert!(styled.svg.is_none());
    }

    fn grade_style(style: &str) -> PelicanGrade {
        grade(
            &pelican_svg("N1", &format!("<style>{style}</style>")),
            "N1",
            false,
        )
    }

    #[test]
    fn rejects_missing_or_broken_svg() {
        assert_eq!(
            grade("我画不了", "N1", false).reasons,
            vec!["未输出 SVG".to_owned()]
        );
        let broken = grade("<svg><g></svg>", "N1", true);
        assert!(broken.reasons.iter().any(|r| r.contains("截断")));
        assert!(broken.reasons.iter().any(|r| r.contains("无法解析")));
        let dtd = grade(
            "<!DOCTYPE svg [<!ENTITY x \"y\">]><svg>&x;</svg>",
            "N1",
            false,
        );
        assert!(dtd.svg.is_none());
    }

    #[test]
    fn simple_svg_flagged() {
        let svg = "<svg><animate/><text>N1</text></svg>";
        let grade = grade(svg, "N1", false);
        assert!(grade.reasons.iter().any(|r| r.contains("过于简单")));
    }

    #[test]
    fn prompt_has_scene_and_nonce() {
        let task = PelicanTask { scene: SCENES[0] };
        let prompt = task.prompt("AB12CD34");
        assert!(prompt.contains(SCENES[0]));
        assert!(prompt.contains("AB12CD34"));
    }
}
