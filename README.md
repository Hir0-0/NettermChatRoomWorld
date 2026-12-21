# NetTerm CifraChain Chat (BBS TCP + P2P Pós-Quântico + Web UI ヒロ // HIRO)

Aplicação de sala de chat TCP estilo **BBS / NetTerm** com **criptografia peer-to-peer (P2P) pós-quântica híbrida**, estruturada segundo a abordagem modular **REA** ([`morluto/rea`](https://github.com/morluto/rea)), alinhada à filosofia de segurança do [**CifraChain**](https://github.com/Hir0-0/CifraChain-cryptFiles) e com interface visual baseada no portfólio [**ヒロ // Hiro · Ateliê Digital**](https://hir0-0.github.io/portfolio/).

> Os recursos originais do repositório (`NettermChatRoom/` com o executável do NetTerm, `font/` e `nodejs-tcp-chat-server-master/`) foram mantidos intactos.

---

## Principais Recursos

- **Interface Visual Alinhada ao Portfólio (`npm run ui`):**
  - Paleta oficial **ヒロ // HIRO** (`#54D930` verde terminal, `#F2E8D5` creme editorial, `#04B2D9` / `#05AFF2` azul construtivista, `#F2A03D` alerta, `#F25430` erro) com alternância em 1 clique entre **CRT Dark** e **Creme Light**, tipografia **Science Gothic** + **JetBrains Mono**, bordas construtivistas e sombras deslocadas.
  - **Barra Lateral Direita Fixa** organizada por categorias (**Conexão & Rede**, **Perfil & Sala**, **Segurança & CifraChain** e **Mídia & Arquivos**) para operar tudo com 1 clique, sem precisar decorar comandos.
  - **Modal de Configuração de Conexão:** escolha entre **Servidor TCP**, **Cliente TCP** ou **P2P Direto (Hamachi / LAN)**, edite IP/Porta, salve **atalhos locais de conexão** e conecte/desconecte visualmente com exibição clara de status e erros.
  - **Modal de Informações do Usuário:** configure apelido (`nick`), status/bio curta, badge, cor, avatar/ícone e visualize/copie o fingerprint PQC da sessão — **100% sincronizado** com os comandos do terminal (`/nick`, `/status`, `/badge`, `/avatar`, `/color`).
- **Figurinhas em Arte ASCII Colorida (Estilo WhatsApp):**
  - Envie imagens (**PNG, JPG, WEBP**) pelo botão na barra lateral, **arrastando e soltando** na tela ou **colando com `Ctrl+V`**.
  - Renderização em **arte ASCII colorida** preservando cores via spans RLE dentro de uma moldura compacta estilo figurinha (alinhada por remetente, responsiva e com botão de copiar ASCII).
  - Trafega **criptografada de ponta a ponta (E2EE)** entre peers modernos e aplica **fallback automático em ASCII monocromático** para clientes TCP puros como o **NetTerm**.
- **Arquitetura Modular REA:** separação estrita em `domain/`, `contracts/`, `ports/`, `providers/`, `application/`, `composition/` e `cli/`, com validação de fronteira via `Result<T, DomainError>`.
- **Compatibilidade Real com NetTerm / Telnet & Modo Hamachi P2P:**
  - Autodetecção de protocolo na porta TCP (`CCNET1` E2EE vs Telnet/NetTerm legado com limpeza de IAC `0xFF`, eco, backspace e aviso de texto plano).
  - Modo **Hamachi / P2P Direto** sem servidor central, pareando diretamente via IP:porta.
- **Criptografia P2P Pós-Quântica Híbrida (CifraChain):**
  - Somente bibliotecas consolidadas: **`@noble/post-quantum`** (**NIST FIPS 203 ML-KEM-768** + **NIST FIPS 204 ML-DSA-65**) e **`node:crypto`** (**ECDH P-256**, **HKDF-SHA256**, **AES-256-GCM**, **SHA-256**).
  - Proteção anti-replay, *Safety Number* verificável e envelopes **`CCHY1`** para `/msg` E2EE mesmo através de um servidor de sala.
- **Retro / Cyberdeck Web OS (`npm run ui`):**
  - **Núcleo do OS & Launcher do Portfólio:** desktop com janelas flutuantes (arrastar, redimensionar, minimizar, maximizar, fechar), efeito opcional de scanlines/CRT, barra de tarefas com relógio, status de conexão/E2EE, paleta de comandos (`Ctrl+K`), launcher de projetos do portfólio (`public/apps.json`) via `<iframe>` e botão **"+ Instalar App"**.
  - **Monitor Climático + Hub de Terrários & Autômatos:** clima ao vivo via Open-Meteo (sem API key) com ícones ASCII coloridos conectado ao barramento do OS, e canvas interativo com **Terrário Vivo**, **Conway's Game of Life** e **Falling Sand**, com opção de fixar como **papel de parede ativo** do desktop.
  - **GitHub Explorer (Por Sessão) + Notícias RSS + Zine BBS:** navegação de repositórios/arquivos/imagens em ASCII usando `username` ou PAT restrito à `sessionStorage`, agregador RSS/Atom (Tech/Games/Ciência) e editor Markdown/TXT com envio direto para o app **Comms**.
  - **Laboratório Criativo e Utilitários:** **Estúdio Pixel & ASCII** (16×16/32×32 + importador com contraste → figurinha no Comms), **Deck de Áudio / Synth** (100% Web Audio API), **Dead Drop** (cofre efêmero com autodestruição por downloads/tempo), **Radar de Telemetria** (ping/latência e mapa visual de peers) e **Laboratório CifraChain Sandbox** (testes isolados de cifragem `CCHY1`).

---

## Tutorial de Primeiros Passos

### 1. Pré-requisitos e Instalação
Instale o **Node.js 20+** (recomendado Node 22 LTS) e baixe o projeto:

```bash
git clone https://github.com/Hir0-0/NettermChatRoomWorld.git
cd NettermChatRoomWorld
npm install
npm run build
```

Opcionalmente, valide o ambiente rodando a suíte de testes:
```bash
npm test
```

### 2. Primeiro Teste Local (na Mesma Máquina em 1 Minuto)
Abra **dois terminais** para experimentar o fluxo completo com a interface visual:

1. **Terminal 1 (Host — cria a sala TCP na porta `4040`):**
   ```bash
   npm run ui -- --ui-port 3000 --nick alice
   ```
   Abra `http://127.0.0.1:3000`, clique em **Configurar Conexão** (barra lateral direita), selecione **Servidor TCP**, confirme `0.0.0.0` e porta `4040`, e clique em **Iniciar Servidor TCP →**.

2. **Terminal 2 (Convidado — conecta como Cliente E2EE):**
   ```bash
   npm run ui -- --ui-port 3001 --nick bob
   ```
   Abra `http://127.0.0.1:3001`, clique em **Configurar Conexão**, selecione **Cliente TCP**, informe Host `127.0.0.1` e porta `4040`, e clique em **Conectar ao Servidor →**.

3. **Teste o perfil, criptografia e figurinha ASCII:**
   - Clique em **Meu Perfil** para personalizar apelido, bio, cor, badge e avatar.
   - Clique em **Inspecionar Cifra & Chaves** para conferir o *Safety Number* e verificar o peer.
   - Gere uma imagem de teste (`npm run demo:sample-image`) e arraste `assets/sample-bbs.png` para o chat (ou use `Ctrl+V` com qualquer print/imagem) para enviar uma **figurinha em arte ASCII colorida**.

> **Dica de segurança sobre portas:** a interface web (`--ui-port 3000`) roda **localmente** em cada máquina (`127.0.0.1`). O tráfego de rede entre participantes acontece pela **porta TCP do chat** (ex.: `4040`), protegida com CifraChain Hybrid PQC.

---

## Guia Completo de Configuração da Chat Room (LAN, Hamachi e Nuvem)

Escolha o cenário de rede ideal para o seu grupo:

| Cenário | Precisa abrir porta no roteador? | Precisa de servidor 24/7? | Melhor modo |
| --- | --- | --- | --- |
| **1. Rede Local (LAN / Wi-Fi)** | Não (só firewall local) | Não | `Servidor TCP` ou `P2P Direto` |
| **2. Hamachi (VPN entre amigos)** | Não | Não | `P2P Direto` ou `Servidor TCP` |
| **3. Servidor Externo (Google Cloud)** | Regra de firewall na VPC | Sim (sala sempre online) | `Servidor TCP` dedicado na VM |

---

### Cenário 1: Rede Local (LAN / Wi-Fi na mesma casa, escola ou escritório)

Ideal quando todos os participantes estão conectados ao mesmo roteador/Wi-Fi.

#### Passo 1 — Descobrir o IP local da máquina Host
- **Windows (PowerShell/CMD):** execute `ipconfig` e anote o **Endereço IPv4** da sua placa Wi-Fi/Ethernet (ex.: `192.168.1.42`).
- **Linux:** execute `hostname -I` ou `ip -4 addr show` (ex.: `192.168.1.42`).
- **macOS:** execute `ipconfig getifaddr en0`.

#### Passo 2 — Liberar a porta TCP `4040` no Firewall da máquina Host
- **Windows (PowerShell como Administrador):**
  ```powershell
  New-NetFirewallRule -DisplayName "NetTerm CifraChain Chat 4040" -Direction Inbound -Protocol TCP -LocalPort 4040 -Action Allow
  ```
- **Linux (UFW):**
  ```bash
  sudo ufw allow 4040/tcp
  ```

#### Passo 3 — Iniciar a sala na máquina Host
- **Via Web UI:** rode `npm run ui -- --ui-port 3000 --nick host`, abra `http://127.0.0.1:3000` → **Configurar Conexão** → **Servidor TCP** → Bind `0.0.0.0`, Porta `4040` → **Iniciar Servidor TCP →**.
- **Ou via CLI puro (sem interface web):**
  ```bash
  npm run server -- --host 0.0.0.0 --port 4040 --room "Sala LAN"
  ```

#### Passo 4 — Conectar a partir dos outros computadores da LAN
- **Via Web UI (recomendado):** rode `npm run ui -- --ui-port 3000 --nick amigo` no outro PC, abra **Configurar Conexão** → **Cliente TCP** → Host `192.168.1.42`, Porta `4040` → salve como atalho `"Sala LAN"` e clique em **Conectar**.
- **Via CLI E2EE:**
  ```bash
  npm run client -- --host 192.168.1.42 --port 4040 --nick amigo
  ```
- **Via NetTerm clássico (`NettermChatRoom/netterm.exe`) ou `telnet`:**
  Conecte em `192.168.1.42` porta `4040` (Telnet/Raw TCP). O servidor ativa automaticamente o modo legado com aviso explícito e fallback monocromático para figurinhas ASCII.

---

### Cenário 2: LogMeIn Hamachi (VPN Virtual / P2P Direto sem Servidor Central)

Ideal para conversar com amigos pela internet **sem abrir portas no roteador** e **sem pagar servidor na nuvem**. (O mesmo fluxo funciona com **Tailscale**, **ZeroTier** ou **WireGuard**.)

#### Passo 1 — Criar ou entrar na mesma rede Hamachi
1. Instale e abra o **LogMeIn Hamachi** em todas as máquinas participantes.
2. Um participante clica em **Rede → Criar nova rede** (defina ID da rede e senha).
3. Os amigos clicam em **Rede → Entrar em rede existente** com o mesmo ID e senha.
4. Cada máquina exibirá um **IPv4 Hamachi** no topo da janela no formato `25.x.x.x` (ex.: Máquina A = `25.10.20.30`, Máquina B = `25.10.20.45`).

#### Passo 2 — Opção A: Modo P2P Direto (Sem Servidor Central)
Cada participante roda um nó autônomo e conecta diretamente ao IP Hamachi do outro:

1. **Máquina A (`25.10.20.30`):**
   - **Web UI:** `npm run ui -- --ui-port 3000 --nick alice` → **Configurar Conexão** → **P2P Direto (Hamachi / LAN)** → IP Local `0.0.0.0`, Porta `4040` → **Iniciar Nó P2P / Hamachi →**.
   - **CLI:** `npm run p2p -- --host 0.0.0.0 --port 4040 --nick alice`

2. **Máquina B (`25.10.20.45`):**
   - **Web UI:** `npm run ui -- --ui-port 3000 --nick bob` → **Configurar Conexão** → **P2P Direto (Hamachi / LAN)** → IP Local `0.0.0.0`, Porta `4041`, Peer Remoto Inicial `25.10.20.30:4040` → salve o atalho `"Hamachi Alice"` → **Iniciar Nó P2P / Hamachi →**.
   - **CLI:** `npm run p2p -- --host 0.0.0.0 --port 4041 --nick bob --peer 25.10.20.30:4040`
   - Para adicionar mais peers em malha depois de iniciado, digite `/connect 25.10.20.99:4040` no chat.

3. **Confirmar identidade criptográfica (anti-MITM):**
   - Ambos clicam em **Inspecionar Cifra & Chaves** (ou digitam `/crypto`), conferem se o **Safety Number** coincide e clicam em **Confirmar Safety Number** (`/crypto verify alice`).

#### Passo 2 — Opção B: Sala Multiusuário no Hamachi (1 Host + vários amigos / NetTerm)
Se houver 3+ amigos ou alguém quiser entrar usando o **NetTerm** clássico, basta a Máquina A iniciar no modo **Servidor TCP** (`0.0.0.0:4040`) e todos os amigos conectarem como **Cliente TCP** (ou via NetTerm) apontando para `25.10.20.30:4040`.

---

### Cenário 3: Servidor Externo na Nuvem (Exemplo: Google Cloud Compute Engine)

Ideal para manter uma **sala BBS pública ou privada online 24/7**, acessível de qualquer lugar do mundo por IP fixo ou domínio, suportando tanto clientes E2EE CifraChain quanto o NetTerm clássico.

> **Importante:** na VM da nuvem, rode **somente o servidor TCP (`npm run server`)** na porta `4040`. Cada usuário abre a **Web UI (`npm run ui`)** ou o **CLI (`npm run client`)** no próprio computador apontando para o IP externo da VM.

#### Passo 1 — Criar uma VM Linux no Google Cloud
No **Google Cloud Console** (ou via `gcloud CLI`):
1. Vá em **Compute Engine → Instâncias de VM → Criar instância**.
2. Configurações recomendadas (compatíveis com o Free Tier do GCP):
   - **Nome:** `netterm-bbs-server`
   - **Região:** `us-central1` (ou `southamerica-east1` para menor latência no Brasil)
   - **Tipo de máquina:** `e2-micro`
   - **Disco de inicialização:** Ubuntu 24.04 LTS ou Debian 12
   - **Rede → Tags de rede:** adicione a tag `netterm-chat`

Ou via `gcloud CLI`:
```bash
gcloud compute instances create netterm-bbs-server \
  --zone=southamerica-east1-a \
  --machine-type=e2-micro \
  --image-family=ubuntu-2404-lts-amd64 \
  --image-project=ubuntu-os-cloud \
  --tags=netterm-chat
```

#### Passo 2 — Liberar a porta TCP `4040` no Firewall da VPC
No **Google Cloud Console**, vá em **Rede VPC → Firewall → Criar regra de firewall**:
- **Nome:** `allow-netterm-chat-4040`
- **Direção:** Entrada (Ingress)
- **Destino:** Tags de destino especificadas → `netterm-chat`
- **Intervalo de IPv4 de origem:** `0.0.0.0/0` (ou restrinja aos IPs do seu grupo)
- **Protocolos e portas:** TCP → `4040`

Ou via `gcloud CLI`:
```bash
gcloud compute firewall-rules create allow-netterm-chat-4040 \
  --allow=tcp:4040 \
  --target-tags=netterm-chat \
  --source-ranges=0.0.0.0/0 \
  --description="Permite trafego TCP da sala NetTerm CifraChain"
```

#### Passo 3 — Instalar Node.js 22 e subir o servidor na VM
Conecte por SSH na VM (`gcloud compute ssh netterm-bbs-server --zone=southamerica-east1-a`) e execute:

```bash
# Instalar Node.js 22 LTS
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git tmux

# Clonar, instalar e compilar
git clone https://github.com/Hir0-0/NettermChatRoomWorld.git
cd NettermChatRoomWorld
npm ci
npm run build

# Gerar identidade PQC persistente do servidor (mesmo fingerprint sempre)
node dist/main.js keygen --out .netterm-chat/server-identity.json
```

#### Passo 4 — Manter a sala rodando em segundo plano (24/7)
**Opção rápida com `tmux`:**
```bash
tmux new -s netterm-bbs
node dist/main.js server --host 0.0.0.0 --port 4040 --room "Atelie BBS Cloud" --identity .netterm-chat/server-identity.json
# Para destacar sem fechar: pressione Ctrl+B e depois D
```

**Opção produção com `systemd` (`/etc/systemd/system/netterm-bbs.service`):**
```ini
[Unit]
Description=NetTerm CifraChain BBS TCP Server
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/NettermChatRoomWorld
ExecStart=/usr/bin/node /home/ubuntu/NettermChatRoomWorld/dist/main.js server --host 0.0.0.0 --port 4040 --room "Atelie BBS Cloud" --identity /home/ubuntu/NettermChatRoomWorld/.netterm-chat/server-identity.json
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```
Ative o serviço:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now netterm-bbs
sudo systemctl status netterm-bbs
```

> **Sala privada somente E2EE na nuvem?** Adicione `--strict-e2ee` ao comando `server` para bloquear automaticamente qualquer conexão em texto plano (NetTerm/Telnet) e aceitar somente clientes com handshake pós-quântico CifraChain.

#### Passo 5 — Conectar dos computadores locais à VM do Google Cloud
Anote o **IP Externo** da VM (ex.: `34.95.120.55` — para que não mude ao reiniciar a VM, promova-o para **IP Estático** em *Rede VPC → Endereços IP*).

- **Via Web UI (em cada PC):**
  1. Execute `npm run ui -- --ui-port 3000 --nick seu_nick` e abra `http://127.0.0.1:3000`.
  2. Clique em **Configurar Conexão** → **Cliente TCP** → Host `34.95.120.55`, Porta `4040`.
  3. Salve como atalho `"GCP Cloud BBS"` e clique em **Conectar ao Servidor →**.
- **Via CLI E2EE:**
  ```bash
  npm run client -- --host 34.95.120.55 --port 4040 --nick seu_nick
  ```
- **Via NetTerm / Telnet** (se `--strict-e2ee` estiver desligado):
  ```bash
  telnet 34.95.120.55 4040
  ```

---

### Checklist Rápido de Solução de Problemas
- **`ECONNREFUSED` / Timeout ao conectar:** verifique se o servidor/nó P2P está ouvindo em `0.0.0.0` (e não apenas `127.0.0.1`) e se a porta `4040/TCP` está liberada no firewall do Windows/Linux ou na regra VPC do Google Cloud.
- **No Hamachi aparece ponto azul/amarelo (túnel retransmitido):** aguarde alguns segundos ou verifique se o Firewall do Windows permite tráfego na interface de rede do Hamachi.
- **Erro `EADDRINUSE`:** já existe outro processo usando a porta `4040` (ou `3000` na Web UI). Escolha outra porta com `--port 4041` ou `--ui-port 3001`.
- **Segurança com NetTerm legado conectado:** quando um cliente NetTerm puro entra na sala, todos recebem aviso. Para mensagens estritamente cifradas mesmo com um cliente legado na sala, use `/msg <nick-e2ee> <mensagem>` (enviado em envelope `CCHY1` ilegível pelo servidor e invisível ao NetTerm).

---

## Estrutura de Pastas (Abordagem REA)

```text
NettermChatRoomWorld/
├── public/              # Cyberdeck Web OS (ヒロ // HIRO): index.html, styles.css, app.js, apps.json
│   └── os/              # Módulos isolados do OS (event-bus, window-manager, desktop, weather, ecosim, github, rss, zine, pixel-studio, synth, deaddrop, telemetry, cifralab)
├── src/
│   ├── domain/          # Tipos puros (UserProfile, ColoredAsciiStickerData, Result<T, E>)
│   ├── contracts/       # Protocolo CCNET1 (inclui profile_update e ascii_sticker) + parser Telnet
│   ├── ports/           # Interfaces (CryptoProviderPort, AsciiConverterPort, FileStorePort, etc.)
│   ├── providers/
│   │   ├── crypto/      # CifraChain Hybrid PQC (ML-KEM-768 + ML-DSA-65 + ECDH + AES-256-GCM) + Sandbox isolado
│   │   ├── transport/   # Transporte TCP, autodetecção legado vs E2EE e handshake
│   │   ├── ascii/       # Conversor de imagens -> ASCII monocromático e figurinhas coloridas RLE
│   │   ├── storage/     # Arquivos recebidos, histórico JSONL e chaves PQC
│   │   ├── apps/        # Registro modular de apps (apps.json + validação de URL)
│   │   ├── weather/     # Monitor Climático Open-Meteo (sem API key) + ícones ASCII coloridos
│   │   ├── ecosim/      # Engine de Terrário Vivo, Game of Life e Falling Sand
│   │   ├── github/      # GitHub Explorer stateless por sessão (PAT apenas em memória/header)
│   │   ├── rss/         # Agregador leve de feeds RSS 2.0 / Atom
│   │   ├── deaddrop/    # Cofre temporário efêmero com autodestruição (downloads/TTL)
│   │   ├── telemetry/   # Coletor de telemetria e radar de peers/latência
│   │   └── web/         # Servidor HTTP/SSE local (HttpUiServer) sem dependências extras
│   ├── application/     # RoomServerService, PeerNodeService, UiSessionController, FileTransferService
│   ├── composition/     # Raiz de composição (createRoomServerRuntime, createPeerNodeRuntime, createWebUiRuntime)
│   ├── cli/             # Parser de argumentos e adaptador readline
│   └── main.ts          # Entrypoint único (ui | server | client | p2p | ascii | keygen)
├── tests/               # Suite Vitest (criptografia, protocolo/ASCII, E2E TCP/P2P, Web UI e módulos Cyberdeck OS)
├── scripts/             # Utilitário gerador de imagem de exemplo
├── docs/                # Documentação arquitetural (docs/ARCHITECTURE.md)
└── NettermChatRoom/     # Cliente NetTerm legado preservado
```

---

## Testar Figurinhas ASCII Coloridas e Arquivos E2EE

```bash
# Gerar imagem de teste (assets/sample-bbs.png)
npm run demo:sample-image

# Converter pela CLI
npm run ascii -- assets/sample-bbs.png --width 64 --mode blocks --color
```

Na **Interface Web**: arraste `assets/sample-bbs.png` (ou qualquer PNG/JPG/WEBP) para o chat, cole com `Ctrl+V` ou clique em **Enviar Figurinha ASCII** na barra lateral direita. No **CLI**, use `/sticker assets/sample-bbs.png 42 blocks` ou `/send assets/sample-bbs.png`.

---

## Comandos de Terminal (Sincronizados com a UI)

| Comando | Descrição |
| --- | --- |
| `/help` (`/ajuda`) | Exibe a lista de comandos disponíveis |
| `/nick <apelido>` | Altera seu apelido (sincroniza com o Modal de Perfil) |
| `/status <texto>` | Atualiza status/bio curta |
| `/badge <tag>` | Atualiza badge de identificação (até 10 caracteres) |
| `/avatar <ícone>` | Atualiza avatar/ícone do perfil |
| `/color <cor>` | Altera cor do nick (`cyan`, `green`, `yellow`, `magenta`, `blue`, `red`, `white`) |
| `/users` (`/peers`) | Lista usuários/peers conectados, fingerprints e status E2EE |
| `/msg <nick> <texto>` | Envia mensagem privada (envelope E2EE `CCHY1` entre clientes compatíveis) |
| `/send <arquivo> [nick]` | Envia arquivo cifrado E2EE em blocos com verificação SHA-256 e progresso |
| `/sticker <img.> [larg] [modo]` | Converte e envia imagem como figurinha ASCII colorida E2EE |
| `/ascii <img.> [larg] [modo]` | Converte imagem local para ASCII (`standard`, `detailed`, `blocks`, `compact`) |
| `/ascii-send <img.> [larg] [modo]` | Converte e transmite arte ASCII para a sala/peers |
| `/crypto` | Inspeciona algoritmo ativo, fingerprints, Safety Number e contadores TX/RX |
| `/crypto verify <nick>` | Marca o fingerprint de um peer como verificado |
| `/connect <ip>:<porta>` | (Modo P2P/Hamachi) Conecta diretamente a outro peer |
| `/history [n]` | Exibe as últimas `n` mensagens do histórico local |
| `/clear` | Limpa a tela do terminal/chat |
| `/quit` | Encerra a sessão |

---

## Verificação e Testes

```bash
npm run typecheck   # Checagem estrita de tipos TypeScript
npm test            # Suite Vitest (criptografia PQC, Telnet/NetTerm, ASCII, P2P e Web UI/figurinhas)
npm run build       # Compilação para dist/
```

Detalhes adicionais em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
