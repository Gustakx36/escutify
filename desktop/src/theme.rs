//! Preto esverdeado + verde neon do logo; Space Grotesk nos títulos, Inter no texto.

pub const BG: &str = "#050706";
pub const SURFACE_HIGH: &str = "#182019";
pub const TEXT: &str = "#F1F6F2";
pub const TEXT_MUTED: &str = "#A0ABA4";
pub const TEXT_FAINT: &str = "#5F6A63";
pub const DANGER: &str = "#FF5D6C";
pub const WARNING: &str = "#FFC145";

/// altura da barra de abas + mini player, para o conteúdo não ficar por baixo
pub const TAB_BAR_HEIGHT: f64 = 64.0;
pub const MINI_PLAYER_HEIGHT: f64 = 64.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Accent {
    pub key: &'static str,
    pub name: &'static str,
    /// cor principal (botões, destaques, tag "salva")
    pub color: &'static str,
    /// versão escura para gradientes
    pub deep: &'static str,
    /// texto sobre a cor principal
    pub ink: &'static str,
}

// "neon" é o verde do logo (#66EA76) puxado para o lima elétrico
pub const ACCENTS: [Accent; 5] = [
    Accent { key: "neon", name: "Escutify", color: "#62F27A", deep: "#17652D", ink: "#03140A" },
    Accent { key: "lima", name: "Lima", color: "#C6FF3D", deep: "#56740F", ink: "#121A02" },
    Accent { key: "violeta", name: "Violeta", color: "#A98BFF", deep: "#4A31A8", ink: "#120A2C" },
    Accent { key: "coral", name: "Coral", color: "#FF7A59", deep: "#93311A", ink: "#2A0B03" },
    Accent { key: "ciano", name: "Ciano", color: "#3DD9F5", deep: "#0F6677", ink: "#03191E" },
];

pub fn accent(key: &str) -> Accent {
    ACCENTS.iter().copied().find(|a| a.key == key).unwrap_or(ACCENTS[0])
}
