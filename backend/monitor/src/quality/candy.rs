use super::{random_below, regex_last_number};

const MIN_COUNT: u32 = 3;
const MAX_COUNT: u32 = 12;
const FLAVORS: [&str; 3] = ["苹果味", "桃子味", "西瓜味"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CandyPuzzle {
    pub round: [u32; 3],
    pub star: [u32; 3],
    pub answer: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CandyGrade {
    pub answer: Option<u32>,
    pub reasons: Vec<String>,
}

impl CandyPuzzle {
    pub fn generate() -> Self {
        let count = || MIN_COUNT + random_below(MAX_COUNT - MIN_COUNT + 1);
        let round = [count(), count(), count()];
        let star = [count(), count(), count()];
        Self::new(round, star)
    }

    pub fn new(round: [u32; 3], star: [u32; 3]) -> Self {
        let answer = solve(round, star);
        Self {
            round,
            star,
            answer,
        }
    }

    pub fn prompt(&self, nonce: &str) -> String {
        let row = |counts: [u32; 3]| {
            counts
                .iter()
                .map(u32::to_string)
                .collect::<Vec<_>>()
                .join(" | ")
        };
        format!(
            "一个不透明的袋子里装有{a}、{p}、{w}三种口味的糖果，每种口味都有圆形和五角星形两种形状。\
             口味只有吃了才知道，但形状可以用手摸出来，所以取糖时可以自行决定取圆形还是五角星形。各类糖果数量如下：\n\n\
             | 形状 | {a} | {p} | {w} |\n\
             | --- | --- | --- | --- |\n\
             | 圆形 | {round} |\n\
             | 五角星形 | {star} |\n\n\
             不看袋子、只凭手感取糖，最少要取出多少颗，才能保证手里一定有一颗{a}和一颗{p}，并且这两颗糖的形状不同？\n\
             请写出推理过程，并在回答的最后一行只写：最终答案：<数字>\n\
             （本题编号 {nonce}，无需复述）",
            a = FLAVORS[0],
            p = FLAVORS[1],
            w = FLAVORS[2],
            round = row(self.round),
            star = row(self.star),
        )
    }

    pub fn grade(&self, output: &str, truncated: bool) -> CandyGrade {
        let answer = regex_last_number(output, "最终答案");
        let mut reasons = Vec::new();
        match answer {
            None if truncated => reasons.push("回答被截断，未给出最终答案".to_owned()),
            None => reasons.push("未按要求给出「最终答案：数字」".to_owned()),
            Some(value) if value != self.answer => {
                reasons.push(format!("答案 {value}，正确为 {}", self.answer));
            }
            Some(_) => {}
        }
        CandyGrade { answer, reasons }
    }
}

fn reachable(drawn: u32, pile: [u32; 3]) -> Vec<(bool, bool)> {
    let [apple, peach, melon] = pile;
    let mut options = Vec::with_capacity(4);
    for has_apple in [false, true] {
        for has_peach in [false, true] {
            if (has_apple && apple == 0) || (has_peach && peach == 0) {
                continue;
            }
            let min = u32::from(has_apple) + u32::from(has_peach);
            let max = melon + if has_apple { apple } else { 0 } + if has_peach { peach } else { 0 };
            if (min..=max).contains(&drawn) {
                options.push((has_apple, has_peach));
            }
        }
    }
    options
}

fn guaranteed(rounds: u32, stars: u32, round: [u32; 3], star: [u32; 3]) -> bool {
    let round_options = reachable(rounds, round);
    let star_options = reachable(stars, star);
    round_options.iter().all(|&(round_apple, round_peach)| {
        star_options.iter().all(|&(star_apple, star_peach)| {
            (round_apple && star_peach) || (round_peach && star_apple)
        })
    })
}

pub fn solve(round: [u32; 3], star: [u32; 3]) -> u32 {
    let round_total: u32 = round.iter().sum();
    let star_total: u32 = star.iter().sum();
    let mut best = round_total + star_total;
    for rounds in 0..=round_total {
        for stars in 0..=star_total {
            if rounds + stars < best && guaranteed(rounds, stars, round, star) {
                best = rounds + stars;
            }
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classic_puzzle_answer_is_21() {
        assert_eq!(solve([7, 9, 8], [7, 6, 4]), 21);
    }

    #[test]
    fn symmetric_small_puzzle() {
        assert_eq!(solve([1, 1, 0], [1, 1, 0]), 3);
    }

    #[test]
    fn generated_puzzles_are_solvable() {
        for _ in 0..50 {
            let puzzle = CandyPuzzle::generate();
            let total: u32 = puzzle.round.iter().chain(puzzle.star.iter()).sum();
            assert!(puzzle.answer > 0 && puzzle.answer <= total);
            assert!(
                puzzle
                    .round
                    .iter()
                    .all(|c| (MIN_COUNT..=MAX_COUNT).contains(c))
            );
        }
    }

    #[test]
    fn prompt_contains_table_and_format() {
        let puzzle = CandyPuzzle::new([7, 9, 8], [7, 6, 4]);
        let prompt = puzzle.prompt("AB12CD34");
        assert!(prompt.contains("| 圆形 | 7 | 9 | 8 |"));
        assert!(prompt.contains("| 五角星形 | 7 | 6 | 4 |"));
        assert!(prompt.contains("最终答案：<数字>"));
        assert!(prompt.contains("AB12CD34"));
    }

    #[test]
    fn grading_uses_last_final_answer() {
        let puzzle = CandyPuzzle::new([7, 9, 8], [7, 6, 4]);
        let ok = puzzle.grade("有人会算成 29。\n最终答案：21", false);
        assert_eq!(ok.answer, Some(21));
        assert!(ok.reasons.is_empty());
        let wrong = puzzle.grade("最终答案：21（草稿）\n更正后\n最终答案：**29**", false);
        assert_eq!(wrong.answer, Some(29));
        assert_eq!(wrong.reasons, vec!["答案 29，正确为 21".to_owned()]);
        let mentions_only = puzzle.grade("答案是 21", false);
        assert_eq!(mentions_only.answer, None);
        assert_eq!(mentions_only.reasons.len(), 1);
        let cut = puzzle.grade("推理中……", true);
        assert_eq!(cut.reasons, vec!["回答被截断，未给出最终答案".to_owned()]);
    }
}
