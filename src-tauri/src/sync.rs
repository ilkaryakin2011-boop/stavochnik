use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use http_body_util::Full;
use hyper::{body::Bytes, service::service_fn};
use hyper_util::rt::TokioIo;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{convert::Infallible, io::Cursor, net::{Ipv4Addr, TcpListener}, sync::{Arc, Mutex}, thread, time::Duration};
use subtle::ConstantTimeEq;
use tauri::State;
use tiny_http::{Header, Method, Response, Server};
use tokio::{sync::oneshot, task::JoinSet};
use tokio_rustls::TlsAcceptor;
use crate::{read_document, AppState, Result};

const PORT: u16 = 8963;
const TLS_PORT: u16 = 8964;
const SERVICE: &str = "Esports Arena Mobile";
const ROUTE: &str = "/v1/snapshot";

pub(crate) type DocumentStore = Arc<Mutex<rusqlite::Connection>>;
type SharedToken = Arc<Mutex<Option<String>>>;

pub struct SyncState {
    token: SharedToken,
    available: bool,
    netbird: Mutex<Option<NetBirdListener>>,
}

struct NetBirdListener { identity: NetBirdIdentity, _shutdown: oneshot::Sender<()> }

#[derive(Serialize, Deserialize)]
struct NetBirdIdentity { ip: Ipv4Addr, certificate: String, key: String, fingerprint: String }

#[derive(Serialize)]
pub struct NetBirdAddress { url: String, fingerprint: String }

impl NetBirdIdentity {
    fn address(&self) -> NetBirdAddress {
        NetBirdAddress { url: format!("https://{}:{TLS_PORT}", self.ip), fingerprint: self.fingerprint.clone() }
    }

    fn new(ip: Ipv4Addr) -> Result<Self> {
        let rcgen::CertifiedKey { cert, signing_key } =
            rcgen::generate_simple_self_signed(vec![ip.to_string()]).map_err(|_| "Не удалось создать сертификат")?;
        Ok(Self {
            ip, fingerprint: format!("{:x}", Sha256::digest(cert.der())),
            certificate: cert.pem(), key: signing_key.serialize_pem(),
        })
    }

    fn tls(&self) -> Result<TlsAcceptor> {
        let error = |_| "Не удалось загрузить сертификат ноутбука".to_owned();
        let certs = rustls_pemfile::certs(&mut Cursor::new(self.certificate.as_bytes()))
            .collect::<std::io::Result<Vec<_>>>().map_err(error)?;
        let key = rustls_pemfile::private_key(&mut Cursor::new(self.key.as_bytes()))
            .map_err(error)?.ok_or("Ключ сертификата отсутствует")?;
        let config = rustls::ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions().map_err(|_| "Режим TLS недоступен")?
            .with_no_client_auth().with_single_cert(certs, key).map_err(|_| "Повреждён сертификат ноутбука")?;
        Ok(TlsAcceptor::from(Arc::new(config)))
    }
}

#[derive(Serialize)]
pub struct SyncStatus { enabled: bool, port: u16, available: bool, netbird: Option<NetBirdAddress> }

fn credential() -> std::result::Result<keyring::Entry, keyring::Error> {
    keyring::Entry::new(SERVICE, "phone-token")
}
fn identity_slot() -> std::result::Result<keyring::Entry, keyring::Error> {
    keyring::Entry::new(SERVICE, "netbird-identity")
}

impl SyncState {
    pub fn start(database: DocumentStore) -> Self {
        let token = Arc::new(Mutex::new(credential().and_then(|entry| entry.get_password()).ok()));
        let available = if let Ok(server) = Server::http(("127.0.0.1", PORT)) {
            let shared = token.clone();
            let store = database.clone();
            thread::spawn(move || {
                for request in server.incoming_requests() {
                    let authorization = request.headers().iter().find(|h| h.field.equiv("Authorization")).map(|h| h.value.as_str());
                    let (code, body) = snapshot(request.url(), request.method() == &Method::Get, authorization, &shared, &store, false);
                    let response = Response::from_string(body.to_string()).with_status_code(code)
                        .with_header(Header::from_bytes("Content-Type", "application/json; charset=utf-8").unwrap())
                        .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap());
                    let _ = request.respond(response);
                }
            });
            true
        } else { false };
        let netbird = identity_slot().and_then(|entry| entry.get_password()).ok()
            .and_then(|saved| serde_json::from_str::<NetBirdIdentity>(&saved).ok())
            .and_then(|identity| start_netbird(identity, token.clone(), database).ok());
        Self { token, available, netbird: Mutex::new(netbird) }
    }
}

fn allowed(authorization: Option<&str>, shared: &SharedToken) -> bool {
    let supplied=authorization.and_then(|value|value.strip_prefix("Bearer "));
    shared.lock().ok().and_then(|key|key.as_ref().map(|key|
        supplied.is_some_and(|value|key.as_bytes().ct_eq(value.as_bytes()).into())
    )).unwrap_or(false)
}

fn snapshot(path: &str, get: bool, authorization: Option<&str>, shared: &SharedToken, database: &DocumentStore, finance_write:bool) -> (u16, Value) {
    if path != ROUTE || !get { return (404, json!({ "error": "Маршрут недоступен" })); }
    if !allowed(authorization, shared) { return (401, json!({ "error": "Устройство не привязано" })); }
    match read_document(database) {
        Ok(document) => (200, json!({
            "version": 1, "revision": document.revision,
            "financeWrite": finance_write,
            "compareHuman": document.data.pointer("/settings/compareHuman"), "hideOdds": document.data.pointer("/settings/hideOdds"), "timezone": document.data.pointer("/settings/timezone"),
            "profile": document.data.pointer("/profiles/real").unwrap_or(&Value::Null)
        })),
        Err(_) => (503, json!({ "error": "Журнал временно недоступен" })),
    }
}

fn private_overlay(ip: Ipv4Addr) -> bool {
    let [first, second, _, _] = ip.octets();
    first == 100 && (64..=127).contains(&second)
}

fn start_netbird(identity: NetBirdIdentity, token: SharedToken, database: DocumentStore) -> Result<NetBirdListener> {
    if !private_overlay(identity.ip) { return Err("Нужен IPv4-адрес ноутбука из NetBird".into()); }
    let tls = identity.tls()?;
    let error = |_| "Не удалось открыть HTTPS на адресе NetBird. Проверьте адрес и состояние частной сети.".to_owned();
    let socket = TcpListener::bind((identity.ip, TLS_PORT)).map_err(error)?;
    socket.set_nonblocking(true).map_err(error)?;
    let (shutdown, mut stop) = oneshot::channel();
    tauri::async_runtime::spawn(async move {
        let Ok(listener) = tokio::net::TcpListener::from_std(socket) else { return };
        let mut connections = JoinSet::new();
        loop {
            tokio::select! {
                _ = &mut stop => break,
                _ = connections.join_next(), if !connections.is_empty() => {},
                incoming = listener.accept(), if connections.len() < 16 => {
                    let Ok((stream, _)) = incoming else { break };
                    let acceptor = tls.clone();
                    let token = token.clone();
                    let database = database.clone();
                    connections.spawn(async move {
                        let Ok(Ok(stream)) = tokio::time::timeout(Duration::from_secs(8), acceptor.accept(stream)).await else { return };
                        let service = service_fn(move |request: hyper::Request<hyper::body::Incoming>| {
                            let token = token.clone();
                            let database = database.clone();
                            async move {
                                let result = if request.uri().path()=="/v1/finance" && request.method()==hyper::Method::POST {
                                    let authorization=request.headers().get(hyper::header::AUTHORIZATION).and_then(|v|v.to_str().ok());
                                    if !allowed(authorization,&token){
                                        (401,json!({"error":"Устройство не привязано"}))
                                    }else{
                                        use http_body_util::{BodyExt,Limited};
                                        match Limited::new(request.into_body(),32_768).collect().await{
                                            Ok(body)=>tokio::task::spawn_blocking(move || crate::mobile_finance::apply(&database,&body.to_bytes()))
                                                .await.unwrap_or_else(|_|(503,json!({"error":"Журнал недоступен"}))),
                                            Err(_)=>(413,json!({"error":"Слишком большая запись"}))
                                        }
                                    }
                                }else{
                                    tokio::task::spawn_blocking(move || {
                                        let authorization=request.headers().get(hyper::header::AUTHORIZATION).and_then(|v|v.to_str().ok());
                                        snapshot(request.uri().path(),request.method()==hyper::Method::GET,authorization,&token,&database,true)
                                    }).await.unwrap_or_else(|_|(503,json!({"error":"Журнал недоступен"})))
                                };
                                Ok::<_, Infallible>(hyper::Response::builder().status(result.0)
                                    .header(hyper::header::CONTENT_TYPE, "application/json; charset=utf-8")
                                    .header(hyper::header::CACHE_CONTROL, "no-store")
                                    .body(Full::new(Bytes::from(result.1.to_string()))).unwrap())
                            }
                        });
                        let connection = hyper::server::conn::http1::Builder::new().keep_alive(false)
                            .serve_connection(TokioIo::new(stream), service);
                        let _ = tokio::time::timeout(Duration::from_secs(25), connection).await;
                    });
                }
            }
        }
    });
    Ok(NetBirdListener { identity, _shutdown: shutdown })
}

#[tauri::command]
pub fn enable_netbird(state: State<AppState>, address: String) -> Result<NetBirdAddress> {
    let ip: Ipv4Addr = address.trim().parse().map_err(|_| "Введите IPv4-адрес ноутбука из NetBird")?;
    if !private_overlay(ip) { return Err("Адрес NetBird должен быть в диапазоне 100.64.0.0–100.127.255.255".into()); }
    let mut listener = state.sync.netbird.lock().map_err(|_| "Подключение недоступно")?;
    if let Some(active) = listener.as_ref().filter(|active| active.identity.ip == ip) {
        return Ok(active.identity.address());
    }
    let slot = identity_slot().map_err(|_| "Хранилище ключей недоступно")?;
    let identity = slot.get_password().ok().and_then(|saved| serde_json::from_str::<NetBirdIdentity>(&saved).ok())
        .filter(|saved| saved.ip == ip).map(Ok).unwrap_or_else(|| NetBirdIdentity::new(ip))?;
    let candidate = start_netbird(identity, state.sync.token.clone(), state.database.clone())?;
    let json = serde_json::to_string(&candidate.identity).map_err(|_| "Не удалось сохранить сертификат")?;
    slot.set_password(&json).map_err(|_| "Не удалось сохранить сертификат Windows")?;
    let address = candidate.identity.address();
    *listener = Some(candidate);
    Ok(address)
}

#[tauri::command]
pub fn disable_netbird(state: State<AppState>) -> Result<()> {
    let mut listener = state.sync.netbird.lock().map_err(|_| "Подключение недоступно")?;
    match identity_slot().and_then(|entry| entry.delete_credential()) {
        Ok(()) | Err(keyring::Error::NoEntry) => { *listener = None; Ok(()) }
        Err(_) => Err("Не удалось удалить сертификат Windows".into()),
    }
}

#[tauri::command]
pub fn sync_status(state: State<AppState>) -> Result<SyncStatus> {
    let enabled = state.sync.token.lock().map_err(|_| "Синхронизация недоступна".to_owned())?.is_some();
    let netbird = state.sync.netbird.lock().map_err(|_| "Подключение недоступно")?;
    Ok(SyncStatus { enabled, port: PORT, available: state.sync.available || netbird.is_some(),
        netbird: netbird.as_ref().map(|active| active.identity.address()) })
}

#[tauri::command]
pub fn pair_phone(state: State<AppState>) -> Result<String> {
    if !sync_status(state.clone())?.available { return Err("Порт синхронизации занят".into()); }
    let mut token = state.sync.token.lock().map_err(|_| "Синхронизация недоступна".to_owned())?;
    let mut random = [0u8; 32];
    getrandom::fill(&mut random).map_err(|_| "Не удалось создать код привязки".to_owned())?;
    let new_token = URL_SAFE_NO_PAD.encode(random);
    credential().and_then(|entry| entry.set_password(&new_token))
        .map_err(|_| "Хранилище ключей недоступно".to_owned())?;
    *token = Some(new_token.clone());
    Ok(new_token)
}

#[tauri::command]
pub fn disconnect_phone(state: State<AppState>) -> Result<()> {
    let mut token = state.sync.token.lock().map_err(|_| "Синхронизация недоступна".to_owned())?;
    match credential().and_then(|entry| entry.delete_credential()) {
        Ok(()) | Err(keyring::Error::NoEntry) => { *token = None; Ok(()) }
        Err(_) => Err("Не удалось отозвать код привязки".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mobile_routes_require_matching_bearer(){
        let token=Arc::new(Mutex::new(Some("isolated-test-token".to_owned())));
        assert!(!allowed(None,&token));
        assert!(!allowed(Some("Bearer different"),&token));
        assert!(allowed(Some("Bearer isolated-test-token"),&token));
    }
}
