use serde::Deserialize;
use serde_json::{json, Value};
use crate::{read_document, vault};
use crate::sync::DocumentStore;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change { kind: String, row: Value, before: Option<Value>, audit_id: String, date: String }

fn fields(row: &Value, allowed: &[&str]) -> bool {
    row.as_object().is_some_and(|o| o.len() == allowed.len() && allowed.iter().all(|k| o.contains_key(*k)))
}
fn string(row: &Value, key: &str, min: usize, max: usize) -> bool {
    row[key].as_str().is_some_and(|s| (min..=max).contains(&s.encode_utf16().count()))
}
fn id(s: &str) -> bool { !s.is_empty() && s.len() <= 100 && s.bytes().all(|c| c.is_ascii_alphanumeric() || c==b'-' || c==b'_') }
fn date(s: &str) -> bool {
    let b=s.as_bytes();
    if b.len()!=24 || ![4,7,10,13,16,19,23].iter().zip(b"--T::.Z").all(|(i,c)|b[*i]==*c) {return false}
    if !b.iter().enumerate().all(|(i,c)|[4,7,10,13,16,19,23].contains(&i)||c.is_ascii_digit()) {return false}
    let n=|start:usize,len:usize|s[start..start+len].parse::<u32>().unwrap_or(0);
    let year=n(0,4);
    let month=n(5,2);
    let days=match month {1|3|5|7|8|10|12=>31,4|6|9|11=>30,2 if year%4==0&&(year%100!=0||year%400==0)=>29,2=>28,_=>0};
    (1..=days).contains(&n(8,2))&&n(11,2)<24&&n(14,2)<60&&n(17,2)<60
}
fn amount(row: &Value, key: &str) -> Option<u64> { row[key].as_u64().filter(|n|*n<=100_000_000_000) }
fn operation(row: &Value) -> bool {
    if !fields(row,&["id","accountId","kind","date","game","match","provider","amount","payout","odds","status","note","removed"]) ||
        !row["date"].as_str().is_some_and(date) || !matches!(row["game"].as_str(),Some("CS2"|"Dota 2")) ||
        !string(row,"match",0,250)||!string(row,"provider",0,250)||!string(row,"note",0,2000)||!row["removed"].is_boolean(){return false}
    let (Some(a),Some(p))=(amount(row,"amount").filter(|x|*x>0),amount(row,"payout")) else {return false};
    let (Some(odds),Some(status))=(row["odds"].as_str(),row["status"].as_str()) else {return false};
    let valid_odds=odds.is_empty()||odds.split_once('.').map_or(
        odds.len()<=5&&odds.bytes().all(|b|b.is_ascii_digit()),
        |(n,f)| (1..=5).contains(&n.len())&&(1..=4).contains(&f.len())&&n.bytes().chain(f.bytes()).all(|b|b.is_ascii_digit()));
    if !valid_odds{return false}
    match row["kind"].as_str(){
        Some("deposit"|"withdrawal"|"expense")=>p==0&&status=="pending",
        Some("bet") if odds.is_empty()||odds.parse::<f64>().is_ok_and(|n|n>1.0)=>match status{
            "pending"|"loss"|"cancelled"=>p==0,"refund"=>p==a,"win"=>p>a,"partial"|"cashout"=>true,_=>false},
        _=>false,
    }
}
pub fn apply(db: &DocumentStore, payload: &[u8]) -> (u16,Value) {
    let err=|status,message| (status,json!({"error":message}));
    let Ok(input)=serde_json::from_slice::<Change>(payload) else{return err(400,"Некорректная запись")};
    let row=input.row;
    let Some(row_id)=row["id"].as_str().filter(|s|id(s)) else{return err(400,"Некорректный ID")};
    if !id(&input.audit_id)||!date(&input.date){return err(400,"Некорректная дата или ID")};
    let (target,limit,valid)=match input.kind.as_str(){
        "account"=>("accounts",1000,fields(&row,&["id","name","currency","opening","created"])&&
            string(&row,"name",1,250)&&matches!(row["currency"].as_str(),Some("RUB"|"EUR"|"USD"|"GBP"|"JPY"))&&
            amount(&row,"opening").is_some()&&row["created"].as_str().is_some_and(date)),
        "card"=>("cards",2000,fields(&row,&["id","name","accountId","last4"])&&string(&row,"name",1,250)&&
            row["last4"].as_str().is_some_and(|s|s.len()==4&&s.bytes().all(|b|b.is_ascii_digit()))),
        "operation"=>("operations",15000,operation(&row)),
        _=>return err(400,"Неизвестный тип записи"),
    };
    if !valid||(target!="operations"&&input.before.is_some()){return err(400,"Проверьте поля записи")}
    // Compare and swap the complete encrypted document. Retry if an unrelated desktop write wins the race.
    for _ in 0..5 {
        let Ok(mut doc)=read_document(db) else{return err(503,"Журнал недоступен")};
        let profile=&mut doc.data["profiles"]["real"];
        if target!="accounts"&&!profile["accounts"].as_array().is_some_and(|a|a.iter().any(|r|r["id"]==row["accountId"])){
            return err(400,"Счёт не найден")
        }
        let Some(rows)=profile[target].as_array_mut() else{return err(503,"Журнал недоступен")};
        let index=rows.iter().position(|v|v["id"]==row_id);
        let before=index.map(|i|rows[i].clone());
        if before.as_ref()==Some(&row){return (200,json!({"saved":true}))}
        if before!=input.before{return err(409,"Запись изменилась. Обновите журнал и повторите.")}
        if let Some(i)=index{rows[i]=row.clone()}else{
            if rows.len()>=limit{return err(409,"Достигнут лимит записей")}
            rows.push(row.clone())
        }
        let Some(audit)=profile["audit"].as_array_mut() else{return err(503,"Журнал недоступен")};
        if audit.iter().any(|r|r["id"]==input.audit_id){return err(409,"Изменение уже обработано")}
        if audit.len()>=25000{return err(409,"Достигнут лимит истории")}
        let action=match target{
            "accounts"=>"Телефон · добавлен счёт","cards"=>"Телефон · добавлена карта",
            _ if row["removed"]==true=>"Телефон · операция отменена",
            _ if before.is_some()=>"Телефон · операция исправлена",
            _=>"Телефон · операция добавлена",
        };
        let mut entry=json!({"id":input.audit_id,"date":input.date,"action":action});
        if target=="operations"{
            if let Some(previous)=before{entry["before"]=previous;}
            entry["after"]=row.clone();
        }
        audit.push(entry);
        if doc.data.to_string().len()>32_000_000{return err(409,"Достигнут лимит журнала")}
        let Ok(content)=vault::seal(&doc.data) else{return err(503,"Не удалось защитить запись")};
        let Ok(conn)=db.lock() else{return err(503,"Журнал недоступен")};
        match conn.execute("UPDATE workspace SET revision=revision+1, content=?1 WHERE id=1 AND revision=?2",rusqlite::params![content,doc.revision]){
            Ok(1)=>return (200,json!({"saved":true})),Ok(_)=>continue,
            Err(_)=>return err(503,"Не удалось сохранить запись"),
        }
    }
    err(409,"Журнал обновляется. Повторите сохранение.")
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc,Mutex};

    #[test]
    fn phone_writes_once_and_keeps_correction_history(){
        let conn=rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE workspace(id INTEGER PRIMARY KEY,revision INTEGER,content TEXT);").unwrap();
        let data=json!({"profiles":{"real":{"accounts":[],"cards":[],"operations":[],"audit":[]}}});
        conn.execute("INSERT INTO workspace VALUES(1,0,?1)",[vault::seal(&data).unwrap()]).unwrap();
        let db=Arc::new(Mutex::new(conn));
        let time="2026-12-14T01:00:00.000Z";
        let submit=|kind:&str,row:Value,before:Option<Value>,id:&str|apply(&db,&serde_json::to_vec(&json!({
            "kind":kind,"row":row,"before":before,"audit_id":id,"date":time
        })).unwrap()).0;
        assert_eq!(submit("account",json!({"id":"cash","name":"Тест","opening":1000,"currency":"RUB","created":time}),None,"a1"),200);
        assert_eq!(submit("card",json!({"id":"card","name":"Карта","accountId":"cash","last4":"1234","cvv":"999"}),None,"a2"),400);
        let deposit=json!({"id":"deposit","accountId":"cash","date":time,"kind":"deposit","game":"CS2","match":"","provider":"","amount":102,"payout":0,"odds":"","status":"pending","note":"","removed":false});
        assert_eq!(submit("operation",deposit.clone(),None,"a3"),200);
        assert_eq!(submit("operation",deposit.clone(),None,"a3"),200);
        let mut correction=deposit.clone();
        correction["amount"]=json!(203);
        assert_eq!(submit("operation",correction.clone(),Some(deposit.clone()),"a4"),200);
        assert_eq!(submit("operation",deposit.clone(),None,"a5"),409);
        let mut cancelled=correction.clone();
        cancelled["removed"]=json!(true);
        assert_eq!(submit("operation",cancelled,Some(correction),"a6"),200);
        let doc=read_document(&db).unwrap();
        assert_eq!(doc.revision,4);
        assert_eq!(doc.data["profiles"]["real"]["operations"].as_array().unwrap().len(),1);
        assert_eq!(doc.data["profiles"]["real"]["audit"][2]["before"]["amount"],102);
    }
}
