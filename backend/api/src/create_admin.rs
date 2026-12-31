use std::error::Error;

use common::PgPool;

use crate::auth::password;

pub async fn run(db: &PgPool, email: Option<String>) -> Result<(), Box<dyn Error>> {
    let email = email
        .map(|raw| raw.trim().to_ascii_lowercase())
        .filter(|email| email.len() <= 254 && email_address::EmailAddress::is_valid(email))
        .ok_or("用法：api create-admin 邮箱")?;
    let secret = rpassword::prompt_password("管理员密码（8-128 个字符，输入时不显示）: ")?;
    if !(8..=128).contains(&secret.chars().count()) {
        return Err("密码长度须为 8 至 128 个字符".into());
    }
    if secret != rpassword::prompt_password("再次输入密码: ")? {
        return Err("两次输入的密码不一致".into());
    }
    let hash = password::hash(secret)
        .await
        .map_err(|error| error.message())?;

    let mut tx = db.begin().await?;
    let existing: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE lower(email) = $1)")
            .bind(&email)
            .fetch_one(&mut *tx)
            .await?;
    if existing {
        return Err("该邮箱已注册，未做任何修改".into());
    }
    sqlx::query(
        "WITH new_user AS (
            INSERT INTO users (email, password_hash, role) VALUES ($1, $2, 'admin') RETURNING id
        ), new_grant AS (
            INSERT INTO admin_grants (user_id, is_super) SELECT id, TRUE FROM new_user
        ) INSERT INTO wallets (user_id, kind) SELECT id, 'consumer' FROM new_user",
    )
    .bind(&email)
    .bind(hash)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    println!("管理员 {email} 已创建");
    Ok(())
}
