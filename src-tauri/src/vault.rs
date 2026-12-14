use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::{io, ptr, slice};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN},
};

fn protect(bytes: &[u8], encrypt: bool) -> io::Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_ptr().cast_mut() };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: ptr::null_mut() };
    // DPAPI allocates the output with LocalAlloc. The allocation belongs to this call only.
    unsafe {
        let success = if encrypt {
            CryptProtectData(&input, ptr::null(), ptr::null(), ptr::null_mut(), ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, ptr::null_mut(), ptr::null(), ptr::null_mut(), ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        };
        if success == 0 { return Err(io::Error::last_os_error()); }
        let result = if output.cbData == 0 { Vec::new() }
            else { slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
        LocalFree(output.pbData.cast());
        Ok(result)
    }
}

pub fn seal(value: &Value) -> Result<String, String> {
    let data = serde_json::to_vec(value).map_err(|error| error.to_string())?;
    let encrypted = protect(&data, true).map_err(|_| "Windows не смогла зашифровать журнал".to_owned())?;
    Ok(json!({ "dpapi": STANDARD.encode(encrypted) }).to_string())
}

pub fn open(content: &str) -> Result<Value, String> {
    let envelope: Value = serde_json::from_str(content).map_err(|_| "Локальные данные повреждены".to_owned())?;
    let encoded = envelope.get("dpapi").and_then(Value::as_str).ok_or("Журнал требует миграции")?;
    let bytes = STANDARD.decode(encoded).map_err(|_| "Зашифрованный журнал повреждён".to_owned())?;
    let clear = protect(&bytes, false).map_err(|_| "Журнал недоступен в этом профиле Windows".to_owned())?;
    serde_json::from_slice(&clear).map_err(|_| "Содержимое журнала повреждено".to_owned())
}

pub fn migrate(conn: &mut Connection, version: i64) -> Result<(), Box<dyn std::error::Error>> {
    if version != 1 { return Ok(()); }
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let clear: String = tx.query_row("SELECT content FROM workspace WHERE id = 1", [], |row| row.get(0))?;
    let value: Value = serde_json::from_str(&clear)?;
    if value.get("dpapi").is_some() {
        open(&clear).map_err(io::Error::other)?;
    } else {
        let encrypted = seal(&value).map_err(io::Error::other)?;
        tx.execute("UPDATE workspace SET content = ?1 WHERE id = 1", [&encrypted])?;
    }
    tx.commit()?;
    conn.execute_batch("VACUUM;")?;
    let busy: i64 = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get(0))?;
    if busy != 0 { return Err(io::Error::other("Закройте другие окна, чтобы завершить шифрование журнала").into()); }
    conn.pragma_update(None, "user_version", 2)?;
    Ok(())
}
