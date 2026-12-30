use roxmltree::{Document, Node, ParsingOptions};

use super::random_below;

struct Animal {
    name: &'static str,
    features: &'static str,
}

struct Ride {
    action: &'static str,
    parts: &'static str,
    motion: &'static str,
    scenes: [&'static str; 4],
}

const ANIMALS: [Animal; 12] = [
    Animal {
        name: "鹈鹕",
        features: "醒目的橙色长嘴和喉囊",
    },
    Animal {
        name: "长颈鹿",
        features: "长脖子、棕色斑块和头顶的小角",
    },
    Animal {
        name: "袋鼠",
        features: "竖起的长耳朵、强壮的后腿和粗长的尾巴",
    },
    Animal {
        name: "狐狸",
        features: "橙红色的毛、尖耳朵和尾尖发白的蓬松大尾巴",
    },
    Animal {
        name: "熊猫",
        features: "黑眼圈、黑耳朵和黑白分明的圆身体",
    },
    Animal {
        name: "企鹅",
        features: "白肚皮、黑色的背和橙色的嘴与脚",
    },
    Animal {
        name: "大象",
        features: "长鼻子、大耳朵和一对象牙",
    },
    Animal {
        name: "火烈鸟",
        features: "粉色羽毛、弯曲的长脖子和细长的腿",
    },
    Animal {
        name: "猫头鹰",
        features: "圆圆的大眼睛、耳羽和层次分明的翅膀",
    },
    Animal {
        name: "柴犬",
        features: "卷起的尾巴、立耳和白色的脸颊",
    },
    Animal {
        name: "树懒",
        features: "深色眼纹、微笑的脸和长长的爪子",
    },
    Animal {
        name: "浣熊",
        features: "黑色眼罩和带深浅环纹的尾巴",
    },
];
const RIDES: [Ride; 8] = [
    Ride {
        action: "骑着自行车",
        parts: "自行车有两个车轮、车架、车把和曲柄踏板，脚踩在踏板上",
        motion: "车轮和踏板持续转动",
        scenes: [
            "清晨的海边木栈道",
            "落叶纷飞的秋日林道",
            "开满野花的春日草坡",
            "有风车的湖畔小路",
        ],
    },
    Ride {
        action: "骑着摩托车",
        parts: "摩托车有两个车轮、油箱、发动机、车把和车灯",
        motion: "车轮持续转动，路面向后移动",
        scenes: [
            "晚霞下的荒漠公路",
            "群山之间的盘山公路",
            "霓虹闪烁的城市夜路",
            "松林环绕的乡间公路",
        ],
    },
    Ride {
        action: "驾驶水上摩托",
        parts: "水上摩托有流线型船身、座椅和车把，船尾溅起浪花",
        motion: "船身随波起伏，水花持续飞溅",
        scenes: [
            "日落时分的海面",
            "椰林环绕的热带海湾",
            "群山倒映的高山湖泊",
            "晴空下的碧蓝海湾",
        ],
    },
    Ride {
        action: "坐在旋转木马上",
        parts: "旋转木马有条纹顶棚、中央立柱、圆形底座和多匹木马",
        motion: "木马上下起伏并环绕移动",
        scenes: [
            "繁星点点的游乐园夜晚",
            "黄昏时分的山谷集市",
            "飘着气球的春日公园",
            "初雪中的城市广场",
        ],
    },
    Ride {
        action: "踩着滑板",
        parts: "滑板有板面、支架和四个轮子，双脚站在板面上保持平衡",
        motion: "轮子持续转动，身体随滑行起伏",
        scenes: [
            "涂鸦墙旁的滑板公园",
            "阳光明媚的海滨步道",
            "樱花飘落的街道",
            "傍晚的城市天台",
        ],
    },
    Ride {
        action: "乘坐热气球",
        parts: "热气球有彩色条纹球囊、绳索、吊篮和燃烧的火焰",
        motion: "热气球上下漂浮，火焰闪烁，云朵移动",
        scenes: [
            "日出时的峡谷上空",
            "云海之上的蓝天",
            "薰衣草花田上空",
            "积雪覆盖的山谷上空",
        ],
    },
    Ride {
        action: "划着皮划艇",
        parts: "皮划艇有细长的船身和座舱，双手握着双头桨",
        motion: "船桨左右交替划水，水波持续扩散",
        scenes: [
            "雨后泛着水光的湿地",
            "红叶映照的秋日河流",
            "两岸峭壁的峡湾",
            "极光下的冰湖",
        ],
    },
    Ride {
        action: "开着蒸汽小火车",
        parts: "小火车有车头、烟囱、驾驶室、车轮和连杆，沿着铁轨行驶",
        motion: "车轮和连杆持续运动，烟囱不断冒出蒸汽",
        scenes: [
            "穿过麦田的乡间铁路",
            "跨越山谷的石拱桥",
            "白雪皑皑的森林",
            "月光下的海岸线",
        ],
    },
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

pub struct PelicanTask {
    animal: &'static Animal,
    ride: &'static Ride,
    scene: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PelicanGrade {
    pub svg: Option<String>,
    pub elements: Option<i32>,
    pub reasons: Vec<String>,
}

impl PelicanTask {
    pub fn random() -> Self {
        let ride = pick(&RIDES);
        Self {
            animal: pick(&ANIMALS),
            ride,
            scene: pick(&ride.scenes),
        }
    }

    pub fn scene(&self) -> String {
        format!("{}{} · {}", self.animal.name, self.ride.action, self.scene)
    }

    pub fn prompt(&self, nonce: &str) -> String {
        format!(
            "请用一个独立的 SVG 画出一只{animal}{action}的画面，并做成可以循环播放的动画。\n\
             要求：{animal}有{features}；{parts}；{motion}；构图完整，配色明快。\n\
             场景：{scene}，请为这个场景单独构图。\n\
             在画面右下角用 <text> 元素写出本次校验码：{nonce}\n\
             只输出 SVG 代码本身，可以使用内联 CSS 或 SMIL 动画；不要输出 HTML、JavaScript、外部图片或外部字体。",
            animal = self.animal.name,
            action = self.ride.action,
            features = self.animal.features,
            parts = self.ride.parts,
            motion = self.ride.motion,
            scene = self.scene,
        )
    }
}

fn pick<T>(items: &[T]) -> &T {
    &items[random_below(items.len() as u32) as usize]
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
    fn prompt_describes_subject_scene_and_nonce() {
        let ride = &RIDES[2];
        let task = PelicanTask {
            animal: &ANIMALS[1],
            ride,
            scene: ride.scenes[0],
        };
        let prompt = task.prompt("AB12CD34");
        for expected in ["长颈鹿驾驶水上摩托", "长脖子", "日落时分的海面", "AB12CD34"]
        {
            assert!(prompt.contains(expected), "{expected}");
        }
        assert_eq!(task.scene(), "长颈鹿驾驶水上摩托 · 日落时分的海面");
    }

    #[test]
    fn random_tasks_vary() {
        let scenes: std::collections::HashSet<String> =
            (0..50).map(|_| PelicanTask::random().scene()).collect();
        assert!(scenes.len() > 20, "{}", scenes.len());
    }
}
