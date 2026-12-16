// migrations/ 目录有变化时重新编译 common，
// 否则新加的迁移文件不会被 sqlx::migrate! 嵌进二进制
fn main() {
    println!("cargo:rerun-if-changed=../migrations");
}
