use crate::{api,entry,AppState,Client,Method,Result,Value,json};
use tauri::State;

async fn fetch(client:&Client,id:u64)->Result<Value>{
    let key=entry("pandascore")?.get_password().map_err(|_|"Нужен ключ PandaScore")?;
    let base=format!("https://api.pandascore.co/teams/{id}");
    let rows=api(client,Method::GET,&format!("{base}/matches?filter[status]=finished&sort=-begin_at&per_page=30"),&key,None).await?;
    let team=api(client,Method::GET,&base,&key,None).await.ok();
    let members:Vec<_>=team.as_ref().filter(|t|t["id"]==id).and_then(|t|t["players"].as_array())
        .into_iter().flatten().filter(|p|p["active"]!=false).filter_map(|p|{
            let name=p["name"].as_str()?;
            let mut player=json!({"name":name});
            if let Some(pid)=p["id"].as_u64().filter(|v|*v>0) {
                player["pandaId"]=json!(pid.to_string());
            }
            Some(player)
        }).take(12).collect();
    let roster:Vec<_>=members.iter().map(|p|&p["name"]).collect();
    Ok(json!({"rows":rows,"roster":roster,"members":members}))
}
#[tauri::command]
pub async fn team_history(state:State<'_,AppState>,id:u64)->Result<Value>{
    fetch(&state.http,id).await
}
#[test]
#[ignore="requires configured PandaScore"]
fn provider_history(){
    tauri::async_runtime::block_on(async {
        let c=Client::builder().redirect(reqwest::redirect::Policy::none()).user_agent("EsportsArena/0.1").build().unwrap();
        for id in [3217,1647]{
            let data=fetch(&c,id).await.unwrap();
            let rows=data["rows"].as_array().unwrap();
            let first=&rows[0];
            println!("id {id}, series {}, roster {}, game {}, end {}, sample {}",rows.len(),data["roster"].as_array().unwrap().len(),first["videogame"]["slug"],first["end_at"],first["games"][0]);
            assert!(rows.iter().all(|r|r["status"]=="finished"));
        }
    });
}
#[test]
#[ignore="optional live coverage audit with configured PandaScore"]
fn team_coverage(){
    let dir=std::path::PathBuf::from(std::env::var_os("ARENA_AUDIT_DIR").unwrap());
    let teams:Vec<Value>=serde_json::from_slice(&std::fs::read(dir.join("teams.json")).unwrap()).unwrap();
    tauri::async_runtime::block_on(async {
        let c=Client::builder().timeout(std::time::Duration::from_secs(14)).redirect(reqwest::redirect::Policy::none()).user_agent("EsportsArena/0.1").build().unwrap();
        for t in teams.iter().take(20) {
            let id=t["id"].as_str().unwrap().parse::<u64>().unwrap();
            let target=dir.join(format!("{id}.json"));
            if target.exists(){continue}
            if let Ok(d)=fetch(&c,id).await{
                let mut rows=Vec::new();
                for r in d["rows"].as_array().unwrap(){
                    if r["forfeit"]==true||r["status"]!="finished"||r["winner_id"].is_null()||r["end_at"].is_null(){continue}
                    let opponents=r["opponents"].as_array().unwrap();
                    if opponents.len()!=2||!opponents.iter().any(|x|x["opponent"]["id"]==id){continue}
                    let games:Vec<_>=r["games"].as_array().into_iter().flatten().filter(|g|g["finished"]==true&&g["forfeit"]==false&&g["winner"]["id"].is_number())
                        .map(|g|json!({"won":g["winner"]["id"]==id,"seconds":g["length"]})).collect();
                    rows.push(json!({"id":r["id"],"date":r["end_at"],"game":r["videogame"]["slug"],"tier":r["tournament"]["tier"],"won":r["winner_id"]==id,"games":games,"opponent":opponents.iter().find(|x|x["opponent"]["id"]!=id).map(|x|&x["opponent"]["name"])}));
                }
                std::fs::write(target,json!({"roster":d["roster"],"rows":rows}).to_string()).unwrap();
                println!("{id}: {} series",rows.len());
            }
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
    });
}
