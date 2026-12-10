# Escutify — bot Discord

Toca na call do Discord usando **a mesma API** do app (stream Opus/WebM do seu servidor, com seu token).

## Como funciona

```
Discord (voz)  ←── PCM ── FFmpeg ── GET /api/tracks/{id}/stream (Bearer token)
                              ↑
                         API Escutify (yt-dlp / storagebox)
```

1. Você usa `/tocar` com uma busca.
2. O bot procura na **sua biblioteca** (`/api/search`); se não acha, no **catálogo** (`/api/catalog/search`).
3. Entra no canal de voz em que você está e abre o stream autenticado (igual ao app).
4. A fila é por servidor Discord; `/pular`, `/pausar`, `/parar`, `/fila`.

O áudio **não** é baixado no PC do bot como arquivo permanente: o FFmpeg lê o HTTP stream e manda para o Discord.

## Pré-requisitos

1. **Conta no [Discord Developer Portal](https://discord.com/developers/applications)**  
   - Nova aplicação → **Bot** → token → `DISCORD_TOKEN`  
   - Em **Privileged Gateway Intents**, não precisa de Message Content (só slash commands).  
   - **OAuth2 → URL Generator**: scopes `bot` + `applications.commands`; permissões **Connect**, **Speak**, **Use Voice Activity** (e **View Channels**).

2. **Token Escutify** (`ESCUTIFY_TOKEN`) — o mesmo tipo do app (Ajustes ou token gerado pelo admin em Acessos).

3. **FFmpeg** no PATH (`ffmpeg -version`). No Windows: [ffmpeg.org](https://ffmpeg.org/download.html) ou `winget install ffmpeg`.

4. Python ≥ 3.10.

## Instalação (Docker)

```bash
cd discord-bot
cp .env.example .env   # Windows: copy .env.example .env
# edite .env: DISCORD_TOKEN, ESCUTIFY_TOKEN, DISCORD_GUILD_IDS
docker compose up -d --build
docker compose logs -f discord-bot
```

A imagem já inclui **FFmpeg** (obrigatório para voz). Não expõe porta: o bot só sai para Discord e para a API Escutify.

### Sem Docker

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python -m bot.main
```

Requer FFmpeg no host.

Para testar só no seu servidor (slash aparece na hora), defina no `.env`:

```env
DISCORD_GUILD_IDS=ID_DO_SEU_SERVIDOR
```

Sem isso, o sync global pode levar até ~1 h.

## Comandos

| Comando      | Ação                          |
|-------------|--------------------------------|
| `/tocar`    | Busca e toca (entra na sua call) |
| `/fila`     | Agora + fila                   |
| `/pular`    | Próxima faixa                 |
| `/pausar`   | Pausa                          |
| `/continuar`| Despausa                       |
| `/parar`    | Limpa fila e sai da call       |
| `/escutify` | Testa token e API              |

## Limitações (MVP)

- Uma escolha por busca (primeiro resultado). Menu com várias opções é o próximo passo natural.
- Um player por servidor; não há “DJ” compartilhado entre servidores.
- Latência um pouco maior que o app nativo (FFmpeg + Discord).
- Respeite os [Termos do Discord](https://discord.com/terms) e o uso do YouTube via seu servidor.

## Estrutura

```
discord-bot/
├── bot/
│   ├── main.py       # slash commands + discord.Client
│   ├── escutify.py   # cliente HTTP da API
│   ├── music.py      # fila + FFmpeg
│   └── config.py     # .env
├── requirements.txt
└── .env.example
```

## API local

Para apontar ao servidor de desenvolvimento:

```env
ESCUTIFY_URL=http://127.0.0.1:8710
```
