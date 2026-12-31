# Projeto Adão — Documento de Visão e Roadmap (Fase 1)

> **Produto:** Adão (Web OS Pessoal + Assistente Local-First)
> **Origem técnica:** Evolução direta do repositório `NettermChatRoomWorld` (Cyberdeck Web OS v2.0, arquitetura REA + CifraChain PQC)
> **Natureza:** Uso pessoal, single-user, multi-dispositivo (PC + celular na LAN/Wi-Fi), qualidade de produto acabado para portfólio e uso diário.
> **Nota histórica:** Análises comerciais anteriores (MRR, pricing, licenciamento BSL, higiene de PI comercial) foram **descartadas** para esta fase e serão arquivadas em `docs/historico/` na Etapa 2.

---

## 1. Visão de 12 Meses

**Adão** é um Web OS pessoal com **alma de Linux**, **porte de Windows** e **leveza do Apple OS** — desenhado desde o primeiro dia para pertencer integralmente ao seu dono, rodando localmente na sua máquina e acessível em todos os seus dispositivos da rede doméstica.

Em 12 meses, o Adão deve entregar quatro experiências integradas sob um único teto coerente:

1. **Sistema operacional pessoal completo no navegador e em shell instalável (Electron):** gerenciamento fluido de janelas no desktop e shell dedicado no celular (`< 768px`), armazenamento local transparente (Explorer + Pacote Office), comunicação P2P pós-quântica (Comms / CifraChain / Dead Drop) e persistência limpa de sessão (exportar/importar estado ao fechar).
2. **Navegação em uma internet limpa e soberana:** evolução do `CyberBrowser` (Remote Browser Isolation em Chromium headless via CDP) combinado a VPN nativa (WireGuard/WARP/Tor), bloqueio agressivo de anúncios, rastreadores e fingerprinting, cookies/histórico estritamente em RAM e downloads confinados ao storage interno do OS — sem vigilância algorítmica, comercial ou governamental.
3. **Entretenimento sem fricção (retrô e jogos atuais):** manutenção integral do `Arcade Hub` (7 jogos nativos multiplayer LAN + emuladores WebAssembly GBA/SNES/PS1 + controle universal `/pad` + Gamepad USB/BT) e evolução arquitetural para hospedar/transmitir **jogos atuais** em baixa latência a partir do host (via integração nativa com GPU/streaming local no desktop).
4. **Assistente pessoal local-first ("Adão") + Laboratório Doméstico:** um assistente embarcado no OS, movido a LLM local (privacidade por padrão, zero telemetria externa), capaz de enxergar o contexto das suas janelas, arquivos e dispositivos, propor e executar ações mediante confirmação explícita, evoluir por *skills* modulares e operar seus dispositivos na LAN (câmeras IP, notebooks da rede, roteadores Wi-Fi).

**Direção estética (fases futuras de rebranding visual):** retrofuturismo tático inspirado em *Blade Runner*, *Cyberpunk 2077* e *Tales from the Loop* — identidade visual imediatamente reconhecível combinada à precisão tipográfica, micro-interações e polimento de UX nível Apple. *(Nesta Fase 1, o visual atual baseado em `public/styles.css` e `public/os/os.css` permanece intocado; muda apenas o nome do produto na Etapa 2.)*

---

## 2. Os Cinco Pilares do Adão

| Pilar | Objetivo | Base Atual no Repositório | Evolução Prevista |
| :--- | :--- | :--- | :--- |
| **(a) Web OS Pessoal Single-User Multi-Device** | Ambiente completo no PC com espelhamento instantâneo para celular/tablet na LAN, sem contas obrigatórias nem nuvem de terceiros. | `src/providers/web/http-ui-server.ts`, `src/providers/network/wifi-bridge-store.ts`, `src/providers/network/lan-discovery.ts`, `public/os/window-manager.js`, `public/os/desktop.js`, `public/os/explorer-app.js`, `public/os/office-app.js` | Rebranding para Adão, modularização HTTP (Etapa 3), shell instalável Electron, exportar/importar sessão completa ao fechar. |
| **(b) Assistente Pessoal Local-First ("Adão")** | Inteligência pessoal rodando localmente (Ollama/`llama.cpp`), consciente do estado do OS, com memória controlável e ações auditadas. | Barramento interno `public/os/event-bus.js`, `src/composition/runtime.ts`, `src/providers/storage/os-storage-provider.ts`, `src/providers/crypto/cifrachain-crypto.ts` | Arquitetura formal (Etapa 1), núcleo REA do assistente, memória criptografada local, primeira *skill* real e confirmação obrigatória para ações sensíveis. |
| **(c) Internet Limpa (`CyberBrowser` + VPN Nativa)** | Navegação isolada em RAM, zero ads/rastreadores, troca de identidade em 1 clique e túnel criptografado nativo. | `src/providers/browser/cdp-chromium-provider.ts`, `src/domain/browser-types.ts`, `src/contracts/browser-contract.ts`, `public/os/browser-app.js` | Listas reais de bloqueio de ads/trackers (EasyList/uBlock-compatible via CDP), integração gerenciada com VPN nativa (WireGuard/WARP/Tor), kill-switch e inspeção de DNS/IP de saída. |
| **(d) Ecossistema Extensível (Plugins, Skills, Temas)** | Permitir crescer o OS sem inflar o núcleo nem quebrar fronteiras REA. | `src/providers/apps/app-registry.ts`, `public/apps.json`, `OS.registerNativeApp` / `OS.registerArcadeGame` (`public/os/desktop.js`, `public/os/arcade-hub-app.js`) | Manifesto padronizado de plugins/skills, registro dinâmico de temas (tokens CSS), ciclo de vida isolado e sandboxing de permissões. |
| **(e) Laboratório Doméstico (LAN / IoT / Rede)** | Painel unificado para observar e gerenciar dispositivos da sua própria rede doméstica. | `src/providers/network/lan-discovery.ts`, `src/providers/telemetry/telemetry-provider.ts`, `public/os/telemetry-app.js` | Descoberta de hosts na LAN, streaming de câmeras IP (RTSP/ONVIF via sidecar Python/FFmpeg), monitoramento de notebooks na rede e diagnóstico de roteadores Wi-Fi. |

---

## 3. Roadmap em Fases (Escopo Fechado — máx. 2 dias por etapa)

Ordem priorizada para maximizar estabilidade arquitetural antes de abrir novas superfícies de código. Nenhuma etapa quebra features existentes nem a suíte de 54 testes.

### Fase 1 — Fundação, Visão, Higiene e Saneamento REA (Etapas 0–3)

| Ordem | Etapa | Escopo Fechado | Entregáveis | Critério de "Pronto" | Esforço Est. |
| :---: | :--- | :--- | :--- | :--- | :---: |
| 1 | **Etapa 0 — Visão & Roadmap** *(atual)* | Consolidar visão de 12 meses, pilares, decisões arquiteturais, mapa de features e riscos com base no código real. | `docs/VISAO_ADao.md` (sem código). | Documento revisado e aprovado pelo dono do projeto. | 0,5 dia |
| 2 | **Etapa 1 — Arquitetura do Assistente** | Especificar acoplamento REA do Adão, leitura do estado do OS, executor de ações com confirmação, memória, personalidade, LLM local, skills e segurança. | `docs/ARQUITETURA_ASSISTENTE.md` (sem código). | Proposta técnica aprovada antes de escrever qualquer linha de código do assistente. | 0,5–1 dia |
| 3 | **Etapa 2 — Higiene & Rebranding** | Remover `NettermChatRoom/` e metadado de licença MIT; renomear produto para **Adão** (`package.json`, `README.md`, `public/os/*`, `public/apps.json`); criar scripts `webos-personal` e `webos-business` no mesmo binário; arquivar análise comercial em `docs/historico/`. | Código cirúrgico + docs atualizados. | `node --check`, `npm run typecheck`, `npm run build`, `npm test` (54/54 verdes), zero features removidas, visual intacto. | 1 dia |
| 4 | **Etapa 3 — Modularização do `HttpUiServer` & Dívida REA** | Quebrar `src/providers/web/http-ui-server.ts` (2.040 linhas, ~82 rotas) em roteadores isolados por domínio (`chat`, `wifi`, `apps`, `weather`, `github`, `rss`, `deaddrop`, `telemetry`, `sandbox`, `bomberman`, `pad`, `emulators`, `browser`, `storage`, `office`, `arcade`); mover tipos hoje em `src/providers/` (`dead-drop-store.ts`, `telemetry-provider.ts`, `wifi-bridge-store.ts`) para `src/domain/` + `src/ports/`. | Roteadores em `src/providers/web/routes/` + tipos em `src/domain/` e `src/ports/`. | 100% das rotas e contratos preservados, `typecheck` + `build` + `npm test` 100% verdes + teste de fumaça HTTP nas rotas principais. | 1,5–2 dias |

### Fase 2 — Produto Instalável, Assistente v1 e Internet Limpa (Etapas 4–7, sob aprovação)

| Ordem | Etapa | Escopo Fechado | Critério de "Pronto" | Esforço Est. |
| :---: | :--- | :--- | :--- | :---: |
| 5 | **Etapa 4 — Shell Instalável Electron** | Empacotar o Adão como app desktop (Electron) inicializando `createWebUiRuntime()` internamente, mantendo LAN/Wi-Fi Bridge e `/pad` ativos para celular, tray icon e fechamento limpo. | App abre em janela nativa no PC, conecta celular na mesma LAN, `npm run webos-personal` continua funcionando fora do Electron. | 1,5–2 dias |
| 6 | **Etapa 5 — Núcleo do Assistente Adão + 1ª Skill** | Implementar contratos/portas/provider REA da Etapa 1 + conector Ollama/`llama.cpp` local + memória efêmera/persistente + confirmação de ações + 1ª skill prática (ex.: organizar arquivos no Explorer / resumir notas do Zine / consultar clima e telemetria). | Chat com Adão funcionando com LLM local real, auditoria de ações ativa, testes unitários com provider mockado 100% verdes. | 2 dias |
| 7 | **Etapa 6 — Internet Limpa (CyberBrowser + VPN Nativa)** | Evoluir `CdpChromiumBrowserProvider` com listas reais de adblock/anti-tracker, proteção de WebRTC/canvas fingerprint, gerenciador de perfil VPN nativo (WireGuard/WARP/Tor) com kill-switch e verificação de IP/DNS de saída. | Bloqueio validado por testes automatizados, toggle de bloqueador e kill-switch operacionais sem regressão nas 5 sessões RAM. | 2 dias |
| 8 | **Etapa 7 — Sessão Portável (Export/Import ao Fechar)** | Empacotar/restaurar estado de trabalho (janelas abertas, notas Zine, favoritos do Browser, memória do Assistente, apps customizados) em snapshot local cifrado opcionalmente via `CifraChainCryptoProvider`. | Exportar ao fechar e restaurar em nova inicialização com integridade SHA-256 verificada em testes. | 1–1,5 dia |

### Fase 3 — Ecossistema, Jogos Atuais, Laboratório Doméstico e Bootável (Etapas 8–11, horizonte 6–12 meses)

| Ordem | Etapa | Escopo Fechado | Critério de "Pronto" | Esforço Est. |
| :---: | :--- | :--- | :--- | :---: |
| 9 | **Etapa 8 — Rebranding Visual & Sistema de Temas** | Aplicar identidade retrofuturista (Blade Runner / Cyberpunk 2077 / Tales from the Loop) com UX nível Apple e engine de temas trocáveis sem alterar lógica dos apps. | Temas alternáveis em runtime, acessibilidade/contraste revisados no desktop e mobile. | 2 dias |
| 10 | **Etapa 9 — Sidecar Python & Laboratório Doméstico** | Serviço auxiliar Python (isolado via porta REA) para câmeras IP (RTSP → MJPEG/WebRTC), scanner de dispositivos LAN, status de notebooks e métricas de roteadores Wi-Fi. | Painel HomeLab exibindo dispositivos locais e stream de câmera IP teste; degradação limpa se sidecar estiver desligado. | 2 dias |
| 11 | **Etapa 10 — Bridge Nativo (C#/.NET) & Jogos Atuais** | Serviço auxiliar Windows em C#/.NET para integração de host (áudio, energia, rede Wi-Fi nativa) e bridge de streaming local de baixa latência (integração Sunshine/Moonlight ou captura DXGI) para rodar jogos modernos dentro do Adão. | Controle do host Windows validado e janela de streaming de jogo local funcional em 60 fps na LAN. | 2 dias |
| 12 | **Etapa 11 — Pendrive Bootável com Adão como Root** *(fase distante)* | Imagem Linux mínima (ex.: Alpine/Debian live + Wayland/Cage + Chromium kiosk/Electron + Adão) com partição persistente cifrada (LUKS/CifraChain) iniciando direto no Adão. | Boot testado em VM (QEMU/VirtualBox) subindo direto na interface do Adão sem desktop intermediário. | 2 dias (PoC) |

---

## 4. Decisões Arquiteturais

### 4.1. Arquitetura REA Mantida como Núcleo Inviolável
O projeto segue estritamente o fluxo unidirecional de dependências já documentado em `docs/ARCHITECTURE.md`:
- `src/domain/` — entidades puras, regras invariantes e `Result<T, DomainError>` (**zero I/O**).
- `src/contracts/` — parsing e validação de borda (HTTP, protocolo `CCNET1`, Telnet/NetTerm, contratos de jogos/emuladores/browser).
- `src/ports/` — interfaces de inversão de dependência (`CryptoProviderPort`, `RemoteBrowserPort`, `EmulatorSaveStatePort`, `BombermanServicePort`, `PadHubServicePort`, `ArcadeGamesServicePort`, etc.).
- `src/application/` — casos de uso puros/orquestração (`UiSessionController`, `RoomServerService`, `PeerNodeService`, `BombermanService`, `ArcadeGamesService`, etc.).
- `src/providers/` — adaptadores concretos (Node `http`, `net`, `crypto`, `fs`, CDP Chromium, Open-Meteo, RSS, GitHub, Office codec).
- `src/composition/runtime.ts` — única raiz de composição que conecta `application/` e `providers/`.

Qualquer evolução futura (Assistente, Electron, Python, C#, VPN, HomeLab) **entra exclusivamente como novos contratos/domínios + novas portas em `src/ports/` + novos providers em `src/providers/`**, preservando 100% da testabilidade com mocks em Vitest.

### 4.2. Electron como Shell Instalável
- **Por quê:** elimina dependência de abrir manualmente o terminal + aba de navegador, entrega ícone no sistema, atalhos globais, janela sem barras duplicadas de browser e prepara caminho para empacotamento instalável (`.exe`/`.AppImage`).
- **Como sem duplicar código:** o processo `main` do Electron importa diretamente o bundle compilado de `dist/composition/runtime.js`, invoca `createWebUiRuntime({ uiHost: '0.0.0.0', uiPort })` e aponta a `BrowserWindow` para `http://127.0.0.1:<port>`.
- **Benefício crítico:** o servidor HTTP/SSE/TCP continua escutando em `0.0.0.0`, garantindo que celulares na rede Wi-Fi continuem conectando ao **Comms**, **Arquivos**, **EcoSim** e **`/pad`** exatamente como hoje. E `npm run webos-personal` continua rodando 100% em Node puro para desenvolvimento rápido ou uso headless.

### 4.3. Backend Auxiliar em Python e/ou C# (Proposta Concreta)
O núcleo **Node.js + TypeScript** permanece como *control plane* principal (hoje com apenas 2 dependências de produção: `@noble/post-quantum` e `jimp`, tempo de boot sub-segundo e 54 testes rodando em ~11s). Linguagens auxiliares entram apenas como **sidecars opcionais isolados**, comunicando-se via HTTP/JSON ou Unix/Named Pipe local (`127.0.0.1`) atrás de uma `Port` REA:

| Runtime | Papel Concreto no Adão | Onde NÃO usar | Fallback quando ausente |
| :--- | :--- | :--- | :--- |
| **Node.js / TypeScript (Núcleo)** | Control plane HTTP/SSE, TCP/P2P CifraChain, jogos LAN determinísticos, gerenciamento de janelas/apps, Explorer, Office, CyberBrowser CDP. | Processamento pesado de vídeo RTSP ou APIs nativas de kernel Windows. | É obrigatório (núcleo do sistema). |
| **Python (Sidecar IA & HomeLab)** | 1) Pipeline local de voz/visão/RAG para o Assistente (embeddings locais, indexação semântica de documentos do Explorer/Zine, Whisper STT / Piper TTS locais) complementando Ollama.<br>2) Transcodificação e ingestão de câmeras IP (RTSP/ONVIF via FFmpeg/OpenCV) para o Laboratório Doméstico. | Não substituir o servidor HTTP principal nem o motor de jogos LAN. | Assistente opera direto com Ollama HTTP API (texto puro); módulo de câmeras exibe aviso claro de sidecar offline. |
| **C# / .NET (Sidecar Host Windows)** | 1) Integração nativa Windows para o Laboratório Doméstico e Desktop (controle de volume/brilho/energia, diagnóstico real de placas Wi-Fi/WMI, orquestração limpa de serviço WireGuard/WARP sem scripts frágeis).<br>2) Bridge de captura/streaming local de baixa latência (DXGI / Sunshine-Moonlight launcher) para rodar **jogos atuais** instalados no PC dentro da janela do Adão ou no celular. | Não duplicar rotas de chat, arquivos, criptografia ou Office. | Adão roda multiplataforma (Linux/Windows/macOS) usando apenas os providers Node já existentes. |

### 4.4. Separação `webos-personal` vs `webos-business` via `npm scripts`
- **Sem duplicar código, sem fork, sem dois servidores:** ambos executam o mesmo entrypoint `src/main.ts ui` com flag explícita de perfil:
  - `"webos-personal": "tsx src/main.ts ui --profile personal"`
  - `"webos-business": "tsx src/main.ts ui --profile business"`
- **O que muda pelo perfil (via configuração injetada na `composition/runtime.ts`):**
  - `personal` (padrão do Adão): todos os apps habilitados (incluindo `arcade-hub`, `ecosim`, `synth`, `pixel-studio`, jogos, emuladores, assistente pessoal e futuro HomeLab).
  - `business`: filtro de catálogo no `AppRegistryProvider` (`src/providers/apps/app-registry.ts`) ocultando apps estritamente recreativos (`arcade-hub`, `cyberbomb`, `the-well`, `beats-studio`), priorizando `comms`, `cyberbrowser`, `explorer`, `cyberoffice`, `deaddrop`, `telemetry`, `cifralab`, `zine`, `github`, `utilities`.
- Os mesmos binários, rotas e testes servem ambos os perfis; `npm run ui` permanece como alias compatível para não quebrar scripts existentes.

---

## 5. Mapa de Features Existentes → Status

Legenda:
- **Intocável:** funcional e estável; proibido alterar sem pedido explícito (zero regressão).
- **Evolui:** mantém 100% da compatibilidade atual, mas recebe refatoração cirúrgica ou evolução planejada nas próximas etapas.
- **Aguarda:** mantido funcionando normalmente; só receberá evolução em fases posteriores.
- **Remover (Etapa 2):** artefatos legados externos fora do propósito atual.

| Feature / Módulo | Arquivos Principais Reais | Status | Observação |
| :--- | :--- | :--- | :--- |
| **Comms (Chat TCP/BBS + P2P Hamachi + NetTerm Legado)** | `src/application/room-server-service.ts`, `peer-node-service.ts`, `ui-session-controller.ts`, `src/providers/transport/tcp-link.ts`, `src/contracts/protocol.ts`, `telnet.ts`, `public/app.js` | **Evolui** | Mantém 100% compatibilidade NetTerm/TCP/Hamachi; ganha rebranding (Etapa 2) e roteador próprio (Etapa 3). |
| **Criptografia PQC CifraChain (`CCNET1` / `CCHY1`)** | `src/providers/crypto/cifrachain-crypto.ts`, `cifrachain-sandbox.ts`, `public/os/cifralab-app.js` | **Intocável** | Núcleo NIST FIPS 203/204 + ECDH P-256 + AES-256-GCM; reutilizado futuramente para cifrar memória do Assistente e snapshots de sessão. |
| **Conversor ASCII & Figurinhas Coloridas RLE** | `src/providers/ascii/jimp-ascii-converter.ts`, `public/os/pixel-studio-app.js` | **Intocável** | E2EE com fallback monocromático NetTerm intacto. |
| **Wi-Fi Bridge (PC ↔ Celular + QR + Shell Mobile)** | `src/providers/network/wifi-bridge-store.ts`, `lan-discovery.ts`, `qr-generator.ts`, `public/os/os.css`, `desktop.js` | **Evolui** | Tipos movidos para `domain/` + `ports/` e rotas extraídas na Etapa 3; mantém upload/download 25 MiB e SSE ao vivo. |
| **Pacote Office (`CyberOffice`)** | `src/providers/office/office-codec.ts`, `public/os/office-app.js`, `office.css` | **Intocável** | Docs, Planilhas, Slides, PDF + import/export `.docx`/`.pdf` protegidos contra alterações não solicitadas. |
| **Jogos Nativos LAN (`CyberBomb v2` + 6 Jogos Etapa 5)** | `src/application/bomberman-service.ts`, `bomberman-bot-ai.ts`, `src/application/arcade/*`, `public/os/bomberman-*`, `arcade-games-renderer.js` | **Intocável** | Motor determinístico + Bots + 6 jogos co-op/PvP protegidos contra alterações não solicitadas. |
| **Emuladores WASM (GBA / SNES / PS1) + Save States** | `src/domain/emulator-types.ts`, `src/providers/emulators/save-state-store.ts`, `public/os/emulator-frame.*`, `arcade-hub-app.js` | **Intocável** | GBA (mGBA), SNES (Snes9x) e PS1 (PCSX-ReARMed + BIOS opcional) mantidos para uso pessoal. |
| **Controle Universal `/pad` + Gamepad API USB/BT** | `src/application/pad-hub-service.ts`, `public/os/pad.*`, `gamepad-manager.js` | **Intocável** | Layout adaptável e baixa latência LAN preservados. |
| **CyberBrowser (Chromium CDP Headless + Proxy/VPN)** | `src/providers/browser/cdp-chromium-provider.ts`, `src/domain/browser-types.ts`, `public/os/browser-app.js` | **Evolui** | Base do pilar "Internet Limpa" (Etapa 6: adblock avançado, anti-fingerprint, VPN nativa gerenciada). |
| **Explorer (Storage Local do OS)** | `src/providers/storage/os-storage-provider.ts`, `public/os/explorer-app.js`, `explorer.css` | **Evolui** | Binário puro preservado; servirá de fonte de contexto (com permissão) para o Assistente Adão e snapshots de sessão. |
| **Dead Drop (Cofre Efêmero RAM)** | `src/providers/deaddrop/dead-drop-store.ts`, `public/os/deaddrop-app.js` | **Evolui** | Tipos movidos para `domain/` + `ports/` (Etapa 3); integrável como ação confirmada do Assistente. |
| **Radar de Telemetria** | `src/providers/telemetry/telemetry-provider.ts`, `public/os/telemetry-app.js` | **Evolui** | Tipos movidos para `domain/` + `ports/` (Etapa 3); expandido no Laboratório Doméstico (Etapa 9). |
| **EcoSim + Monitor Climático Open-Meteo** | `src/providers/ecosim/ecosim-engine.ts`, `src/providers/weather/open-meteo-provider.ts`, `public/os/ecosim-app.js`, `weather-app.js` | **Aguarda** | Estável; eventos no `event-bus.js` poderão ser lidos pelo Assistente Adão. |
| **GitHub Explorer + RSS + Zine + Synth + Utilitários** | `src/providers/github/`, `rss/`, `public/os/github-app.js`, `rss-app.js`, `zine-app.js`, `synth-app.js`, `utilities-app.js` | **Aguarda** | Estáveis; Zine e Utilitários serão alvos naturais de *skills* do Assistente. |
| **Gerenciador de Janelas, Desktop e `AppRegistry`** | `src/providers/apps/app-registry.ts`, `public/apps.json`, `public/os/window-manager.js`, `desktop.js`, `event-bus.js` | **Evolui** | Rebranding para Adão + suporte a perfis `personal`/`business` (Etapa 2) + janela do Assistente (Etapa 5). |
| **Servidor HTTP Monolítico (`HttpUiServer`)** | `src/providers/web/http-ui-server.ts` (2.040 linhas) | **Evolui** | Dívida arquitetural priorizada na Etapa 3 (divisão em roteadores por feature sem mudar nenhuma URL). |
| **Binários/C/HLP legados do NetTerm original** | `NettermChatRoom/` (66 arquivos, ~2,3 MB) | **Remover (Etapa 2)** | Artefato histórico de terceiros não utilizado pelo runtime atual. |

---

## 6. Mapa de Features Novas → Prioridade e Fase

| Feature Nova | Prioridade | Fase / Etapa | Dependências |
| :--- | :---: | :--- | :--- |
| **Rebranding para Adão + Higiene + Perfis `webos-personal` / `webos-business`** | **P0** | Fase 1 — Etapa 2 | Etapa 0 aprovada |
| **Modularização de `http-ui-server.ts` + limpeza de tipos REA** | **P0** | Fase 1 — Etapa 3 | Etapa 2 concluída |
| **Arquitetura e Núcleo do Assistente Pessoal "Adão" (LLM local + 1ª Skill)** | **P0** | Fase 1 (Etapa 1 doc) → Fase 2 (Etapa 5 código) | Etapas 1 e 3 |
| **Shell Instalável Electron (mantendo LAN/Wi-Fi Bridge)** | **P0** | Fase 2 — Etapa 4 | Etapas 2 e 3 |
| **Internet Limpa: Adblock real + Anti-fingerprint + VPN nativa gerenciada** | **P1** | Fase 2 — Etapa 6 | Etapa 3 |
| **Exportar / Importar Sessão ao Fechar (snapshot local cifrado)** | **P1** | Fase 2 — Etapa 7 | Etapas 3 e 4 |
| **Rebranding Visual Retrofuturista + Engine de Temas (UX nível Apple)** | **P1** | Fase 3 — Etapa 8 | Etapa 4 |
| **Sistema Formal de Plugins e Skills com Manifesto** | **P1** | Fase 2/3 — Etapas 5 e 8 | Etapas 1 e 3 |
| **Laboratório Doméstico (Câmeras IP RTSP, Notebooks LAN, Roteadores Wi-Fi via Sidecar Python)** | **P2** | Fase 3 — Etapa 9 | Etapas 3 e 5 |
| **Jogos Atuais (Streaming Local GPU / Bridge Windows C#/.NET)** | **P2** | Fase 3 — Etapa 10 | Etapa 4 |
| **Pendrive Bootável com Adão como Root** | **P2** | Fase 3 — Etapa 11 (distante) | Etapas 4, 6 e 7 |

---

## 7. Riscos Técnicos e Dependências entre Etapas

### Cadeia de Dependências Críticas
```text
Etapa 0 (Visão) ──► Etapa 1 (Arq. Assistente) ──────────────────► Etapa 5 (Assistente v1) ──► Etapa 9 (HomeLab + IA)
       │                                                                ▲
       └──► Etapa 2 (Higiene/Rebrand) ──► Etapa 3 (Modularizar HTTP) ───┼──► Etapa 4 (Electron) ──► Etapa 7 (Sessão) ──► Etapa 11 (USB Boot)
                                                    │                   │            └──► Etapa 10 (C# Bridge / Jogos Atuais)
                                                    └───────────────────┴──► Etapa 6 (Internet Limpa + VPN)
```

### Principais Riscos Técnicos e Mitigações

| Risco | Impacto | Probabilidade | Mitigação Concreta |
| :--- | :---: | :---: | :--- |
| **1. Regressão silenciosa ao modularizar `http-ui-server.ts` (2.040 linhas, 82 rotas)** | Alto | Média | Manter assinaturas HTTP/SSE 100% idênticas; extrair um domínio de rota por vez; rodar todos os 54 testes Vitest + smoke test HTTP em cada lote de extração. |
| **2. Consumo de RAM/VRAM de LLM local + Chromium headless (`CyberBrowser`) simultâneos** | Alto | Alta | Configurar limite de contexto e modelos quantizados (Q4_K_M de 3B–8B via Ollama/`llama.cpp`), lazy-start do modelo só quando o Assistente for invocado e manter o teto de 5 sessões RAM no `CdpChromiumBrowserProvider`. |
| **3. Ações autônomas indevidas do Assistente no OS (ex.: deletar arquivo ou disparar Dead Drop sem querer)** | Alto | Média | Política *deny-by-default* com allowlist explícita de ações, classificação de risco (`read` / `write` / `destructive` / `network`), confirmação modal obrigatória para qualquer efeito colateral sensível e log de auditoria local. |
| **4. Complexidade operacional de múltiplos runtimes (Node + Electron + Python + C#)** | Médio | Média | Manter **Node/REA 100% autossuficiente**; Python e C# são sidecars estritamente opcionais descobertos por health-check local em `127.0.0.1`, nunca requisitos de build do núcleo. |
| **5. Quebra de sites pelo bloqueador agressivo de ads/fingerprinting no CyberBrowser** | Médio | Alta | Preservar o toggle instantâneo de bloqueador por sessão (já existente em `cdp-chromium-provider.ts`) e permitir exceções temporárias em RAM por domínio. |
| **6. Incompatibilidade de pacotes npm / bloat de dependências** | Médio | Baixa | Regra rígida de zero dependências novas sem aprovação explícita (hoje apenas `@noble/post-quantum` e `jimp` em `dependencies`). |
| **7. Divergência de paths de runtime (`.netterm-chat/` vs futuro `.adao/`)** | Médio | Média | Na Etapa 2 manter compatibilidade/fallback de leitura para `.netterm-chat/` (ou adiar migração do diretório de dados com aviso) para não perder identidade PQC nem histórico local existente. |

---

## 8. Apêndice Preliminar — Arquitetura do Assistente "Adão" *(prévia da Etapa 1)*

> Este apêndice estabelece as diretrizes preliminares que serão detalhadas em contratos completos em `docs/ARQUITETURA_ASSISTENTE.md` na **Etapa 1** (sem código nesta fase).

1. **Acoplamento via REA:**
   - **Proposta preliminar:** O Assistente é composto por **domínio próprio** (`src/domain/assistant-types.ts`), **contratos** (`src/contracts/assistant-contract.ts`), **portas** (`src/ports/assistant-port.ts` — `LlmInferencePort`, `AssistantMemoryPort`, `OsStateReaderPort`, `OsActionExecutorPort`, `SkillRegistryPort`), **serviço de aplicação** (`src/application/assistant-service.ts`) e **providers concretos** (`src/providers/assistant/ollama-provider.ts`, `local-memory-store.ts`, etc.), conectados na **mesma `composition/runtime.ts`** (não em um servidor paralelo), expondo rotas dedicadas `/api/assistant/*` (SSE para streaming de tokens).
2. **Leitura de Estado do OS (Somente Leitura via `OsStateReaderPort`):**
   - O Assistente nunca acessa diretamente instâncias internas de outros providers. Recebe um *snapshot* controlado via porta contendo: apps instalados (`AppRegistryProvider`), lista de arquivos/metadados do `OsStorageProvider`, telemetria (`TelemetryProvider`), clima atual (`OpenMeteoProvider`), estado das janelas reportado pelo frontend (`window-manager.js`) e — somente quando explicitamente autorizado — trechos recentes do chat/Zine.
3. **Execução de Ações com Confirmação Obrigatória:**
   - Toda ação proposta pelo LLM retorna como `ActionProposal` estruturada (validada por `src/contracts/assistant-contract.ts`), nunca como código arbitrário `eval`/shell.
   - Ações de leitura pura (`list_files`, `read_weather`, `get_telemetry`) podem executar automaticamente conforme allowlist; ações com efeito colateral (`open_app`, `create_file`, `create_deaddrop`, `browser_navigate`, `delete_file`) exigem token de confirmação explícita do usuário na UI antes de passar ao `OsActionExecutorPort`.
4. **Memória Persistente vs. Efêmera:**
   - Flag explícita `memoryMode: 'ephemeral' | 'persistent'` por sessão.
   - **Efêmera:** apenas em RAM, descartada ao encerrar a sessão ou clicar em "Limpar Memória".
   - **Persistente:** armazenada localmente em JSONL/SQLite leve no storage do OS, opcionalmente cifrada em repouso com a identidade local CifraChain (`CifraChainCryptoProvider`), com comando direto de inspeção e expurgo total/seletivo.
5. **Personalidade "Adão":**
   - Definida por arquivo declarativo local editável (ex.: `persona.json` / `persona.md`), versionado localmente para reversão em 1 clique — separando *system prompt base*, preferências aprendidas (sempre visíveis e editáveis pelo usuário) e limites de comportamento.
6. **LLM Local Primeiro (Privacidade by Design):**
   - Engine primária recomendada: **Ollama** (API HTTP local `http://127.0.0.1:11434`) ou **`llama.cpp` server** (OpenAI-compatible local em `127.0.0.1:8080`), rodando modelos open source como `Qwen2.5`, `Llama 3.1/3.2`, `Mistral` ou `Gemma`.
   - Fallback para APIs externas (OpenAI / Anthropic / Google) **desligado por padrão** (`externalFallbackEnabled: false`), exigindo ativação explícita + chave fornecida pelo usuário + aviso visual na interface quando ativo.
7. **Extensibilidade (Skills) e Segurança:**
   - Cada *skill* declara manifesto (`id`, `name`, `description`, `inputSchema`, `riskLevel`, `permissions`), entra na allowlist do `SkillRegistryPort` e registra cada invocação em um log local append-only de auditoria (`assistant-audit.jsonl`).

---

## 9. Inventário do Que Foi Analisado no Repositório

Para garantir 100% de aderência à realidade do código (sem nada inventado), foram inspecionados diretamente:

- **Estrutura raiz e diretórios:** listagem completa da raiz (`assets/`, `dist/`, `docs/`, `font/`, `NettermChatRoom/`, `nodejs-tcp-chat-server-master/`, `public/`, `scripts/`, `src/`, `tests/`).
- **Métricas reais de código:**
  - `src/` + `public/` (`.ts` e `.js`): **37.320 linhas** (45.894 linhas incluindo `.css` e `.html`).
  - `src/providers/web/http-ui-server.ts`: **2.040 linhas** e **82 verificações de rota (`pathname`)**.
  - Total de módulos mapeados: **60 arquivos em `src/`**, **43 arquivos em `public/`**, **14 suítes Vitest em `tests/`** (54 testes verdes confirmados no commit `d2b1797`).
- **Arquivos lidos integralmente ou nas seções de contrato/cabeçalho:**
  - `package.json` (scripts atuais, `"license": "MIT"`, dependências `@noble/post-quantum` e `jimp`).
  - `docs/ARCHITECTURE.md` (documentação REA + protocolo `CCNET1`/`CCHY1`).
  - `src/composition/runtime.ts` (raiz de composição `createRoomServerRuntime`, `createPeerNodeRuntime`, `createWebUiRuntime`).
  - `src/main.ts` (comandos CLI `ui`, `server`, `client`, `p2p`, `ascii`, `keygen`, `help`).
  - `src/ports/index.ts` (interfaces de porta existentes).
  - `public/apps.json` (catálogo completo dos 22 apps: 17 nativos + 5 iframe).
  - `public/os/event-bus.js` (barramento pub/sub interno do frontend).
  - `src/providers/deaddrop/dead-drop-store.ts`, `src/providers/telemetry/telemetry-provider.ts`, `src/providers/network/wifi-bridge-store.ts` (tipos atualmente definidos dentro de `providers/` que serão migrados na Etapa 3).
  - `src/providers/browser/cdp-chromium-provider.ts` (arquitetura CDP headless atual).
- **Achados de higiene verificados para a Etapa 2:**
  - `NettermChatRoom/` contém **66 arquivos legados** de terceiros (`.exe`, `.dll`, `.HLP`, `.c`, `.INI`, `.TXT`, `Thumbs.db` — ~2,3 MB).
  - Existe também o diretório legado `nodejs-tcp-chat-server-master/` na raiz do repositório.
  - **Não há arquivo `LICENSE` na raiz hoje** — apenas o campo `"license": "MIT"` em `package.json` (além de `NettermChatRoom/LICENSE.HLP` e `LICENSE.cnt`).
  - **`docs/analise_rentabilidade_netterm_cyberdeck_os.pdf` não está presente em `docs/` no momento** (atualmente `docs/` contém apenas `docs/ARCHITECTURE.md`).
