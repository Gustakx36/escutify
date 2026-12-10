//! Cache simples de dados da API por chave ('home', 'playlist:<id>', …): mostra o que
//! já tem na hora e revalida em segundo plano, como um SWR mínimo. Guardado no
//! computador: sem internet o app abre com a última versão de cada tela.
//!
//! Ao revalidar, dados iguais mantêm a mesma referência: nada re-renderiza.

use std::any::Any;
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::rc::Rc;

use dioxus::prelude::*;
use futures_util::future::LocalBoxFuture;
use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::api::ApiError;
use crate::{rt, storage};

const STALE_MS: f64 = 4000.0;

#[derive(Clone, Default)]
pub struct Entry {
    pub data: Option<Rc<dyn Any>>,
    pub error: Option<ApiError>,
    pub loading: bool,
    pub fetched_at: f64,
}

impl PartialEq for Entry {
    // `fetched_at` não entra: revalidar sem mudança não re-renderiza
    fn eq(&self, other: &Self) -> bool {
        let same_data = match (&self.data, &other.data) {
            (Some(a), Some(b)) => std::ptr::eq(Rc::as_ptr(a) as *const (), Rc::as_ptr(b) as *const ()),
            (None, None) => true,
            _ => false,
        };
        same_data && self.error == other.error && self.loading == other.loading
    }
}

pub static CACHE: GlobalSignal<HashMap<String, Entry>> = Signal::global(HashMap::new);

type Fetcher = Rc<dyn Fn() -> LocalBoxFuture<'static, Result<Rc<dyn Any>, ApiError>>>;

thread_local! {
    static FETCHERS: RefCell<HashMap<String, Fetcher>> = RefCell::new(HashMap::new());
    static IN_FLIGHT: RefCell<HashSet<String>> = RefCell::new(HashSet::new());
    static MOUNTED: RefCell<HashMap<String, usize>> = RefCell::new(HashMap::new());
    static HYDRATED: RefCell<HashSet<String>> = RefCell::new(HashSet::new());
}

fn persistable(key: &str) -> bool {
    !key.starts_with("admin:") && key != "system" && !session_only(key)
}

/// Artista (página e nome → id): cada carga é uma ida ao YouTube Music. Fica só na
/// memória até fechar o app e não revalida ao voltar; "Tentar de novo" recarrega.
fn session_only(key: &str) -> bool {
    key.starts_with("artist")
}

fn patch(key: &str, f: impl FnOnce(&mut Entry)) {
    let mut cache = CACHE.write();
    f(cache.entry(key.to_string()).or_default());
}

pub fn load(key: &str, force: bool) {
    let Some(fetcher) = FETCHERS.with(|f| f.borrow().get(key).cloned()) else { return };
    if !force {
        if let Some(entry) = CACHE.peek().get(key) {
            if rt::now_ms() - entry.fetched_at < STALE_MS || (session_only(key) && entry.data.is_some()) {
                return;
            }
        }
    }
    if !IN_FLIGHT.with(|f| f.borrow_mut().insert(key.to_string())) {
        return;
    }
    patch(key, |e| e.loading = true);
    let key = key.to_string();
    spawn_forever(async move {
        let result = fetcher().await;
        match result {
            Ok(data) => patch(&key, |e| {
                e.data = Some(data);
                e.error = None;
                e.loading = false;
                e.fetched_at = rt::now_ms();
            }),
            Err(err) => patch(&key, |e| {
                e.error = Some(err);
                e.loading = false;
            }),
        }
        IN_FLIGHT.with(|f| f.borrow_mut().remove(&key));
    });
}

pub fn get<T: 'static>(key: &str) -> Option<Rc<T>> {
    CACHE.peek().get(key)?.data.clone()?.downcast::<T>().ok()
}

pub fn set<T: Serialize + 'static>(key: &str, data: T) {
    if persistable(key) {
        storage::write(&storage::cache_file(key), &data);
    }
    let data: Rc<dyn Any> = Rc::new(data);
    patch(key, |e| {
        e.data = Some(data);
        e.error = None;
        e.fetched_at = rt::now_ms();
    });
}

/// Recarrega na hora o que está na tela; o resto recarrega quando voltar a aparecer.
pub fn invalidate(prefixes: &[&str]) {
    let keys: Vec<String> = CACHE.peek().keys().filter(|k| prefixes.iter().any(|p| k.starts_with(p))).cloned().collect();
    for key in keys {
        if MOUNTED.with(|m| m.borrow().get(&key).copied().unwrap_or(0)) > 0 {
            load(&key, true);
        } else if let Some(entry) = CACHE.write().get_mut(&key) {
            entry.fetched_at = 0.0;
        }
    }
}

/// F5: recarrega tudo o que está montado (menos os artistas: seriam idas ao YouTube Music).
pub fn refresh_mounted() {
    let keys: Vec<String> =
        MOUNTED.with(|m| m.borrow().iter().filter(|(k, n)| **n > 0 && !session_only(k)).map(|(k, _)| k.clone()).collect());
    for key in keys {
        load(&key, true);
    }
}

/// Ao sair da conta: apaga o que foi guardado das telas.
pub fn clear_all() {
    CACHE.write().clear();
    HYDRATED.with(|h| h.borrow_mut().clear());
    storage::clear_cache();
}

pub struct Cached<T> {
    pub data: Option<Rc<T>>,
    pub error: Option<ApiError>,
    key: String,
}

impl<T> Cached<T> {
    pub fn refresh(&self) {
        load(&self.key, true);
    }
}

/// Hook do cache: hidrata do disco, carrega se estiver velho e acompanha só a própria chave.
pub fn use_cached<T, F, Fut>(key: String, fetch: F) -> Cached<T>
where
    T: Clone + PartialEq + Serialize + DeserializeOwned + Send + 'static,
    F: Fn() -> Fut + 'static,
    Fut: Future<Output = Result<T, ApiError>> + 'static,
{
    let hook_key = use_hook(|| {
        let k = key.clone();
        let fetch = Rc::new(fetch);
        let fetcher: Fetcher = Rc::new(move || {
            let k = k.clone();
            let fut = fetch();
            Box::pin(async move {
                let data = fut.await?;
                // igual ao que já estava: mantém a referência (nada re-renderiza)
                if let Some(old) = get::<T>(&k) {
                    if *old == data {
                        return Ok(old as Rc<dyn Any>);
                    }
                }
                if persistable(&k) {
                    storage::write(&storage::cache_file(&k), &data);
                }
                Ok(Rc::new(data) as Rc<dyn Any>)
            })
        });
        FETCHERS.with(|f| f.borrow_mut().insert(key.clone(), fetcher));
        MOUNTED.with(|m| *m.borrow_mut().entry(key.clone()).or_default() += 1);
        let k = key.clone();
        spawn(async move {
            hydrate::<T>(&k).await;
            load(&k, false);
        });
        key.clone()
    });
    {
        let k = hook_key.clone();
        use_drop(move || MOUNTED.with(|m| *m.borrow_mut().entry(k).or_default() -= 1));
    }
    let k = hook_key.clone();
    let entry = use_memo(move || CACHE.read().get(&k).cloned().unwrap_or_default());
    let entry = entry.read();
    Cached {
        data: entry.data.clone().and_then(|d| d.downcast::<T>().ok()),
        error: entry.error.clone(),
        key: hook_key,
    }
}

async fn hydrate<T: DeserializeOwned + Send + 'static>(key: &str) {
    if !persistable(key) || !HYDRATED.with(|h| h.borrow_mut().insert(key.to_string())) {
        return;
    }
    if CACHE.peek().get(key).is_some_and(|e| e.data.is_some()) {
        return;
    }
    let file = storage::cache_file(key);
    // cache ilegível: segue sem ele
    let Some(data) = rt::bg(async move { storage::read::<T>(&file) }).await else { return };
    if CACHE.peek().get(key).is_none_or(|e| e.data.is_none()) {
        let data: Rc<dyn Any> = Rc::new(data);
        patch(key, |e| e.data = Some(data));
    }
}

/// Roda `f` (ex.: semear o tempo real) sempre que chega um dado novo da tela — depois do
/// render, como o useEffect do app.
pub fn use_on_data<T: 'static>(data: &Option<Rc<T>>, f: fn(&T)) {
    let last = use_hook(|| Rc::new(std::cell::Cell::new(std::ptr::null::<()>())));
    if let Some(d) = data {
        let ptr = Rc::as_ptr(d) as *const ();
        if last.get() != ptr {
            last.set(ptr);
            let d = d.clone();
            spawn(async move { f(&d) });
        }
    }
}

/// Valor derivado de um dado do cache, recalculado só quando o dado muda (mesma
/// referência = mesmo valor, sem re-render das linhas).
pub fn use_derived<T: 'static, U: 'static>(data: &Option<Rc<T>>, f: fn(&T) -> U) -> Option<crate::ui::Shared<U>> {
    let cache = use_hook(|| Rc::new(RefCell::new(None::<(*const (), crate::ui::Shared<U>)>)));
    let d = data.as_ref()?;
    let ptr = Rc::as_ptr(d) as *const ();
    let mut slot = cache.borrow_mut();
    if slot.as_ref().map(|(p, _)| *p) != Some(ptr) {
        *slot = Some((ptr, crate::ui::Shared::new(f(d))));
    }
    slot.as_ref().map(|(_, v)| v.clone())
}
