# Comece aqui (uso pessoal)

Só existem **3 coisas secretas** e **3 ações** sua. O resto já está no projeto.

---

## O que **você** precisa fazer (nessa ordem)

### A) Discord — pegar o token do **bot**

1. Abra: https://discord.com/developers/applications/1563680872174059590  
2. Menu esquerdo: **Bot**  
3. **Reset Token** → confirme → **copie** o token (só aparece uma vez).  
   - Isso **não** é o “ID do aplicativo” nem a “chave pública”.  
4. (Recomendado) Desligue **Public Bot** se quiser que só você adicione o bot com o link.

**Não cole o token no chat com ninguém.**

---

### B) Discord — bot no servidor

1. Abra o arquivo **`CONVITE.md`** desta pasta e clique no link.  
2. Escolha seu servidor → **Autorizar**.  
3. O bot entra no servidor (vai ficar **offline** até o passo E).

---

### C) Discord — ID do servidor (para os comandos `/` aparecerem rápido)

1. Discord → **Configurações do usuário** → **Avançado** → ative **Modo desenvolvedor**.  
2. Clique com o botão direito no **ícone do seu servidor** → **Copiar ID do servidor**.

---

### D) Escutify — token do usuário

1. No app Escutify (celular ou desktop): **Ajustes** → copie o token de acesso  
   **ou** use um token que o admin gerou em **Acessos**.  
2. Esse token define **de qual biblioteca** o bot toca.

---

### E) Arquivo `.env`

No PowerShell:

```powershell
cd C:\Users\PICHAU\Desktop\Projetos\escutify\discord-bot
copy .env.example .env
notepad .env
```

Preencha **só estas linhas** (apague os `...`):

```env
DISCORD_TOKEN=cole_o_token_do_passo_A
ESCUTIFY_TOKEN=cole_o_token_do_passo_D
ESCUTIFY_URL=https://escutify.cutwise.site
DISCORD_GUILD_IDS=cole_o_id_do_passo_C
```

Salve.

### F) Rodar com **Docker** (recomendado)

Precisa do [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows) ou Docker no Linux.

```powershell
cd C:\Users\PICHAU\Desktop\Projetos\escutify\discord-bot
docker compose up -d --build
```

Ver se está ok:

```powershell
docker compose logs -f discord-bot
```

Parar: `docker compose down`  
Reiniciar depois de mudar o `.env`: `docker compose up -d --build`

No Discord o bot deve ficar **online** enquanto o container estiver rodando.

<details>
<summary>Sem Docker (só Python)</summary>

```powershell
.\.venv\Scripts\activate
pip install -r requirements.txt
python -m bot.main
```

Deixe a janela aberta.
</details>

---

### G) Testar

1. Entre em um **canal de voz**.  
2. `/etfy` + nome da música **ou** link do YouTube → o servidor resolve e toca (baixa se precisar).  
3. `/fila`, `/pular`, `/parar` para controlar a call.

**Importante:** a API em produção precisa ter o endpoint `GET /api/resolve` (atualize o deploy da API junto com o bot).

---

## O que **não** precisa fazer no portal

Na página **Informações gerais** do aplicativo, deixe **vazio**:

- URL de endpoint de interações  
- URL de verificação de cargos vinculados  
- Termos de serviço  
- Política de privacidade  

Tags: se obrigar, use **Music** e **Utility** e pronto.

---

## Se der erro

| Sintoma | O que checar |
|--------|----------------|
| `DISCORD_TOKEN` inválido | Token do menu **Bot**, não ID do app |
| Comando `/` não aparece | `DISCORD_GUILD_IDS` certo; espere 1 min e reinicie o bot |
| Bot entra mas sem som | `ffmpeg -version` no PowerShell |
| Erro na API | `ESCUTIFY_TOKEN` válido; teste `/escutify` |
