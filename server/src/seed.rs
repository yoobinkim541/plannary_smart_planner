//! Demo account with realistic data. Running it again replaces only that account.

use rusqlite::named_params;

use crate::{
    config::Config,
    db::{self, DAY_MS},
    password, sample_data,
};

const EMAIL: &str = "demo@planary.app";
const PASSWORD: &str = "planary123";
const NAME: &str = "김유빈";

pub fn run(config: &Config) -> Result<(), String> {
    let mut db = db::open(&config.db_path)?;
    let hash = password::hash(PASSWORD);
    let mut insert = || {
        let tx = db::write_tx(&mut db)?;
        db::run(&tx, "DELETE FROM users WHERE email = $email", named_params! { "$email": EMAIL })?;
        db::run(
            &tx,
            "INSERT INTO users (email, password_hash, display_name, school, student_id, bio, onboarding_completed, created_at)
             VALUES ($email, $hash, $name, '서울과학기술대학교', '24100000', '데이터베이스 텀프로젝트 데모 계정', 1, $createdAt)",
            named_params! {
                "$email": EMAIL, "$hash": hash, "$name": NAME,
                "$createdAt": db::iso(db::now_ms() - 30 * DAY_MS),
            },
        )?;
        sample_data::insert(&tx, tx.last_insert_rowid(), NAME)?;
        tx.commit()
    };
    insert().map_err(|e: rusqlite::Error| format!("seed failed: {e}"))?;
    println!("[planary] {EMAIL} / {PASSWORD} -> {}", config.db_path.display());
    Ok(())
}
