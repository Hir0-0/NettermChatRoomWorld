# Projeto Adão — Arquitetura Técnica do Assistente Pessoal (Etapa 1)

> **Status:** Proposta técnica para aprovação (nenhuma linha de código escrita nesta etapa).
> **Base arquitetural:** Arquitetura REA (`docs/ARCHITECTURE.md`) + `docs/VISAO_ADao.md`.
> **Princípios obrigatórios:** Local-first, privacidade por padrão (API externa **desligada** por default), zero quebra de fronteiras REA, zero dependências npm novas sem aprovação explícita, confirmação obrigatória para ações sensíveis e auditoria local completa.

---

## 1. Modelo de Acoplamento ao OS via REA

### Decisão Central: Provider isolado vs. Composition Root própria?

**Decisão:** O Assistente **Adão** **NÃO** é apenas um `provider` solto nem uma segunda aplicação/servidor HTTP paralelo. Ele é um **módulo completo de aplicação REA** (`domain` + `contracts` + `ports` + `application` + `providers`) conectado dentro da **mesma Composition Root existente** (`src/composition/runtime.ts`), seguindo exatamente o mesmo padrão já adotado em `BombermanService` (`src/application/bomberman-service.ts`), `PadHubService` (`src/application/pad-hub-service.ts`) e `ArcadeGamesService` (`src/application/arcade/arcade-games-service.ts`).

**Por quê?**
1. **Um único ciclo de vida:** `createWebUiRuntime()` em `src/composition/runtime.ts` já centraliza `controller`, `appRegistry`, `osStorageProvider`, `browserProvider`, `deadDropStore`, `telemetryProvider`, `weatherProvider` e `crypto`. Conectar o Assistente ali elimina IPC redundante, portas TCP extras e duplicação de SSE.
2. **Testabilidade pura em Vitest:** com `AssistantService` em `src/application/` dependendo apenas de interfaces em `src/ports/assistant-port.ts`, 100% da lógica de orquestração, allowlist, confirmação e memória é testável com *fakes* determinísticos, sem precisar de Ollama rodando no CI.
3. **Composition helper dedicado para CLI / Electron:** além da injeção em `createWebUiRuntime()`, podemos expor uma fábrica opcional `createAssistantModule(deps)` em `src/composition/runtime.ts` (ou `src/composition/assistant-runtime.ts` importado por `runtime.ts`) caso o futuro modo CLI (`npm run assistant`) precise subir o Assistente em modo headless sem subir o servidor web completo.

### Mapa de Camadas REA do Assistente

```text
public/os/assistant-app.js              # UI da janela Adão + modal de confirmação + SSE streaming
public/os/event-bus.js                  # Recebe eventos do OS e reporta ações de UI (abrir/focar janela)
       │ HTTP/SSE (/api/assistant/*)
       ▼
src/providers/web/routes/assistant.ts   # Roteador HTTP/SSE (pós-Etapa 3) — validação via contracts/
       │
       ▼
src/application/assistant-service.ts    # Caso de uso principal: sessão, montagem de contexto, loop LLM,
       │                                # geração de ActionProposal, gate de confirmação e auditoria
       ├──► src/domain/assistant-types.ts       # Entidades puras, RiskLevel, MemoryMode, PersonaProfile (ZERO I/O)
       ├──► src/contracts/assistant-contract.ts # Validação de borda: prompts, proposals, skills, config (Result<T, E>)
       └──► src/ports/assistant-port.ts         # Interfaces (inversão de dependência):
              ├── LlmInferencePort              # Inferência streaming + tool/action calling
              ├── AssistantMemoryPort           # Memória efêmera (RAM) e persistente (disco cifrado)
              ├── AssistantPersonaPort          # Leitura, edição, versionamento e rollback da personalidade
              ├── OsStateReaderPort             # Leitura controlada e redatada do estado do OS
              ├── OsActionExecutorPort          # Execução isolada de ações aprovadas no OS
              ├── SkillRegistryPort             # Catálogo e ciclo de vida de skills
              └── AssistantAuditPort            # Log append-only de prompts/ações/decisões
       ▲
       │ implementam as portas (injetados em src/composition/runtime.ts)
src/providers/assistant/
  ├── ollama-llm-provider.ts            # Provider primário local (HTTP nativo Node fetch -> 127.0.0.1:11434)
  ├── llamacpp-llm-provider.ts          # Alternativa local OpenAI-compatible (127.0.0.1:8080)
  ├── external-llm-provider.ts          # Fallback opcional (OpenAI/Anthropic/Google) — DESLIGADO por padrão
  ├── local-memory-store.ts             # RAM (efêmera) + JSONL cifrado em repouso via CryptoProviderPort
  ├── persona-store.ts                  # .adao/assistant/persona.json + histórico de versões
  ├── os-state-bridge.ts                # Adaptador de leitura que consulta providers/services do OS via snapshot
  ├── os-action-bridge.ts               # Adaptador de execução (Explorer, DeadDrop, Browser, Comms/UI)
  ├── skill-registry.ts                 # Carregamento e validação de manifestos de skills
  └── jsonl-audit-logger.ts             # Log append-only em .adao/assistant/audit.jsonl
```

---

## 2. Acesso ao Estado do OS (Sem Violar Fronteiras REA)

O `AssistantService` **nunca** recebe referências diretas a `HttpUiServer`, `CdpChromiumBrowserProvider`, `OsStorageProvider`, `DeadDropStore` ou `UiSessionController`. Toda leitura passa exclusivamente por `OsStateReaderPort`, implementado por `OsStateBridge` na camada `src/providers/assistant/os-state-bridge.ts` (conectado na `composition/runtime.ts`).

### Fontes de Estado e Política de Exposição (Princípio do Menor Privilégio)

| Fonte no OS | Origem Real no Repositório | O que o Assistente pode ler | Proteção / Redação Obrigatória |
| :--- | :--- | :--- | :--- |
| **Janelas Abertas e Foco** | `public/os/window-manager.js` (`windows` Map) → enviado pelo frontend via `POST /api/assistant/ui-state` ou no payload da mensagem | Lista de `{ id, title, minimized, maximized, active }` e app em foco. | Apenas metadados de janela; nunca captura DOM ou conteúdo de senha em inputs. |
| **Apps Instalados** | `AppRegistryProvider.listApps()` (`src/providers/apps/app-registry.ts`) + `public/apps.json` | `id`, `name`, `category`, `kind`, `description`. | Somente leitura; respeita o perfil ativo (`personal` vs `business`). |
| **Arquivos do OS (Explorer)** | `OsStorageProvider.listDirectory()` e `readFile()` (`src/providers/storage/os-storage-provider.ts`) | Árvore de pastas (`Documentos`, `Planilhas`, `Apresentacoes`, `Downloads`, `Imagens`) e leitura de texto sob demanda. | Mantém a jaula `resolveSafePath()` intacta; leitura de conteúdo restrita a arquivos textuais (`<= 256 KB` por leitura) e somente quando solicitado por skill/usuário. Nunca lê chaves em `.netterm-chat/ui-identity.json`. |
| **Histórico do Chat (`Comms`)** | `UiSessionController.getSnapshot()` + `JsonlHistoryStore.readRecent(limit)` (`src/providers/storage/local-storage.ts`) | Últimas `N` mensagens (default `N = 0`, **opt-in por sessão** via checkbox "Compartilhar contexto do Comms"). | **Desligado por padrão** em cada nova sessão para não vazar conversas privadas para o contexto do modelo sem intenção explícita. Mensagens E2EE só entram se o usuário autorizar a leitura local. |
| **Telemetria, Clima e Browser** | `TelemetryProvider.buildSnapshot()`, `OpenMeteoProvider`, `RemoteBrowserPort.listSessions()` (`src/ports/browser-port.ts`) | Contadores de saúde do OS, clima atual, títulos/URLs das abas abertas no CyberBrowser (máx. 5). | Nunca lê cookies ou tokens de sessão do Chromium nem o PAT do `GitHubSessionProvider` (que vive apenas em `sessionStorage` no cliente). |

### Contrato Ilustrativo de `OsStateReaderPort`
```ts
export interface OsContextScope {
  readonly includeWindows: boolean;       // default: true
  readonly includeApps: boolean;          // default: true
  readonly includeStorageTree: boolean;   // default: true (apenas nomes/pastas, não conteúdo)
  readonly includeTelemetry: boolean;     // default: true
  readonly includeWeather: boolean;       // default: true
  readonly includeBrowserTabs: boolean;   // default: false (opt-in)
  readonly includeChatHistory: boolean;   // default: false (opt-in explícito)
  readonly chatHistoryLimit?: number;     // máx. 20 mensagens
}
```

---

## 3. Execução de Ações no OS (Proposta → Validação → Confirmação → Execução)

O Assistente **nunca executa código arbitrário** (`eval`, `child_process`, SQL dinâmico ou comandos shell livres). Toda interação com o OS ocorre por um protocolo estruturado em **4 fases**:

```text
[1. LLM propõe ActionProposal (JSON tipado)]
       │
       ▼
[2. Contract Parser + Allowlist + Policy Engine] ──► (negado) ──► Registra na auditoria e informa usuário
       │ (permitido)
       ├── riskLevel === 'read' (ex.: listar arquivos, ler clima)
       │        └──► Executa direto via OsActionExecutorPort → devolve resultado ao LLM
       │
       └── riskLevel ∈ {'ui', 'write', 'network', 'destructive'}
                └──► Cria PendingConfirmation (TTL 120s, token criptográfico único)
                          │
                          ▼
               [3. UI exibe Card de Confirmação explícito com parâmetros exatos]
                     ├── Usuário clica [Recusar] ──► Cancelado + log de auditoria
                     └── Usuário clica [Confirmar] ──► POST /api/assistant/confirm/:proposalId
                                                            │
                                                            ▼
                                               [4. OsActionExecutorPort executa + grava auditoria]
```

### Catálogo Inicial de Ações Suportadas (Allowlist Fechada)

| Ação (`actionId`) | Destino Real no OS | Nível de Risco | Confirmação Obrigatória? |
| :--- | :--- | :---: | :---: |
| `os.list_files` | `OsStorageProvider.listDirectory()` | `read` | Não (somente leitura) |
| `os.read_text_file` | `OsStorageProvider.readFile()` (somente texto `<= 256 KB`) | `read` | Configurável (padrão: Não em `Documentos/`, Sim em `Downloads/`) |
| `os.get_telemetry` / `os.get_weather` | `TelemetryProvider` / `OpenMeteoProvider` | `read` | Não |
| `ui.open_app` / `ui.focus_window` | Evento SSE `assistant_ui_command` → `public/os/event-bus.js` → `window-manager.js` | `ui` | **Sim** (ou "auto-aprovar abertura de apps na sessão") |
| `os.create_file` / `os.update_file` | `OsStorageProvider.writeFile()` (restrito à jaula `os-storage`) | `write` | **Sim** (mostra caminho + diff/prévia do texto) |
| `os.delete_file` | `OsStorageProvider.deleteItem()` | `destructive` | **Sim (sempre)** — impossível colocar em auto-aprovação |
| `deaddrop.create` | `DeadDropStore.create()` (`src/providers/deaddrop/dead-drop-store.ts`) | `write` | **Sim** (mostra título, TTL e limite de downloads) |
| `browser.open_url` | `RemoteBrowserPort.createSession()` / `navigate()` (`src/ports/browser-port.ts`) | `network` | **Sim** (mostra URL completa antes de navegar; bloqueia `file://`, `javascript:` e IPs privados exceto localhost se permitido) |
| `comms.draft_message` | Preenche o campo de entrada do `Comms` sem enviar automaticamente | `ui` | **Sim** (envio final na rede TCP/P2P é sempre disparado pelo usuário) |

> **Regra de Ouro:** O Assistente pode *redigir* mensagens no Comms ou *propor* a criação de um Dead Drop, mas ações com impacto externo/irreversível jamais disparam sem clique explícito do usuário no token de confirmação (`proposalId` de uso único).

---

## 4. Modelo de Memória (Persistente vs. Efêmera)

### Flag por Sessão (`memoryMode`)
Toda conversa com o Adão nasce com uma flag explícita e visível no cabeçalho da janela:
- **`ephemeral` (Efêmera — RAM only):**
  - Mantida exclusivamente em um `Map` em memória no processo Node (`LocalAssistantMemoryStore`).
  - Zero escrita em disco (nem histórico, nem fatos extraídos).
  - Destruída automaticamente ao fechar a sessão, clicar em **"Nova Sessão Efêmera"** ou encerrar o servidor.
  - Ideal para assuntos sensíveis ou sessões descartáveis (mesma filosofia do `DeadDropStore` e do `CyberBrowser`).
- **`persistent` (Persistente — Local Cifrada):**
  - Salva localmente em `.adao/assistant/memory/` (fora de `public/` e nunca exposta pelo Explorer por padrão).
  - Separada em duas camadas claras:
    1. **Episódica (`sessions/<sessionId>.enc.jsonl`):** transcrições de conversas marcadas como persistentes.
    2. **Semântica / Fatos (`facts.enc.json`):** lista curta, legível e editável pelo usuário de fatos/preferências (ex.: *"Prefere respostas curtas em português"*, *"Usa Windows + WSL para dev"*). Cada fato possui `{ id, text, sourceSessionId, createdAt, pinned }`.

### Criptografia em Repouso (Zero Dependências Novas)
- Reutiliza diretamente a identidade PQC local já existente em `src/providers/crypto/cifrachain-crypto.ts` (`CryptoProviderPort.sealCifraChainEnvelope` / `openCifraChainEnvelope` — `CCHY1`: ML-KEM-768 + ECDH P-256 + HKDF-SHA256 + AES-256-GCM + ML-DSA-65), selando cada bloco/arquivo para o próprio `PeerPublicBundle` local do usuário.
- Se o usuário preferir inspecionar em texto puro durante depuração, uma opção explícita `encryptMemoryAtRest: true` (ligada por padrão) permite alternar com aviso claro.

### Expurgo e Controle Total (Direito ao Esquecimento Local)
O usuário dispõe de **4 granularidades de expurgo** na UI e na API (`DELETE /api/assistant/memory`):
1. **Apagar fato individual** (`DELETE /api/assistant/memory/facts/:id`).
2. **Apagar sessão específica** (`DELETE /api/assistant/memory/sessions/:id`).
3. **Expurgar por janela temporal** (ex.: últimas 24h ou mais antigos que 30 dias).
4. **Botão "Wipe Total da Memória"** (requer confirmação explícita): sobrescreve com zeros (`crypto.randomBytes` / `fs.truncate` + `fs.unlink`) os arquivos locais de memória e limpa a RAM imediatamente, preservando (ou opcionalmente resetando) a personalidade base.

---

## 5. Personalidade "Adão"

### Identidade, Tom e Estilo
- **Papel:** copiloto técnico e guardião pessoal do Web OS — combinação de pragmatismo de engenheiro Unix, clareza silenciosa estilo Apple e personalidade retrofuturista sutil (sem teatrinhos excessivos nem verbosidade artificial).
- **Tom padrão:** direto, calmo, leal ao dono, transparente sobre limitações e riscos. Responde em português do Brasil por padrão, evita bajulação e sempre separa *fato observado no OS* de *hipótese/sugestão*.
- **Modos ajustáveis por slider/preset:** `Conciso` (padrão), `Técnico Detalhado` ou `Conversacional`.

### Como a Personalidade Aprende, Evolui e Continua Reversível
A personalidade **nunca** é um estado opaco escondido em pesos de rede neural. Ela é representada por um artefato declarativo local em `.adao/assistant/persona.json` com **3 blocos separados**:

```json
{
  "version": 3,
  "updatedAt": "2026-12-31T16:30:00Z",
  "immutableCore": {
    "name": "Adão",
    "safetyRules": [
      "Nunca executar ação sensível sem confirmação explícita.",
      "Nunca enviar dados para API externa quando externalFallbackEnabled=false."
    ]
  },
  "editableStyle": {
    "language": "pt-BR",
    "verbosity": "concise",
    "tone": "pragmatic-calm",
    "customInstructions": "Priorizar arquitetura REA e exemplos objetivos."
  },
  "learnedTraits": [
    {
      "id": "trait_01",
      "statement": "Usuário prefere comandos curtos e validação explícita antes de commits.",
      "confidence": "approved",
      "createdAt": "2026-12-31T16:30:00Z"
    }
  ]
}
```

- **Evolução assistida (nunca silenciosa):** ao detectar um padrão recorrente em sessões persistentes, o Adão *propõe* um novo `learnedTrait` ao usuário (*"Percebi que você sempre prefere respostas em tópicos curtos. Quer salvar isso na minha personalidade?"*). O traço só entra no prompt após clique de aprovação.
- **100% editável e reversível:**
  - Editor visual na aba **Personalidade** da janela do Adão para editar `editableStyle` e remover qualquer `learnedTrait`.
  - Cada alteração gera um snapshot automático em `.adao/assistant/persona-history/v<N>.json` (últimas 20 versões), permitindo **Rollback em 1 clique** para qualquer versão anterior ou **"Restaurar Padrão de Fábrica"**.

---

## 6. Execução Local de LLM e Política de Fallback Externo

### Engines Open Source Recomendadas (Zero Dependências npm no Núcleo)
Como o Node.js 22 já possui `fetch` nativo com `ReadableStream`, o `LlmInferencePort` fala com engines locais por HTTP loopback (`127.0.0.1`), sem adicionar nenhum SDK externo ao `package.json`:

| Engine Local | Endpoint Local Padrão | Por que recomendar | Papel no Adão |
| :--- | :--- | :--- | :--- |
| **Ollama** *(recomendado)* | `http://127.0.0.1:11434` (`/api/chat`, `/api/tags`) | Instalação em 1 passo no Windows/Linux/macOS, gestão simples de modelos quantizados, suporta *tool calling* nativo e descarrega modelo da VRAM quando ocioso (`keep_alive`). | **Provider primário** (`OllamaLlmProvider`) |
| **`llama.cpp` (`llama-server`)** | `http://127.0.0.1:8080/v1/chat/completions` | Máximo controle de memória/threads, roda direto de um único executável C++ + arquivo `.gguf`, excelente para futuro pendrive bootável (Etapa 11). | **Provider secundário** (`LlamaCppLlmProvider`, compatível também com LM Studio) |

### Modelos Open Source Sugeridos e Requisitos de Hardware

| Perfil de Máquina | Hardware Referência | Modelos Recomendados (Quantização `Q4_K_M`) | RAM/VRAM Estimada | Uso Ideal no Adão |
| :--- | :--- | :--- | :---: | :--- |
| **Leve / Notebook sem GPU dedicada** | CPU 4–8 cores, 8–16 GB RAM | `qwen2.5:3b`, `llama3.2:3b`, `gemma2:2b` | ~2,5–3,5 GB RAM | Chat rápido, resumo de notas Zine, classificação de ações simples |
| **Intermediário (Equilibrado)** *(alvo principal)* | GPU 6–8 GB VRAM (ex.: RTX 3060/4060) ou 16 GB RAM | `qwen2.5:7b-instruct`, `llama3.1:8b`, `mistral:7b` | ~5–6 GB VRAM/RAM | **Tool calling confiável**, leitura de documentos do Explorer, skills do OS |
| **Estação Forte / Dev** | GPU 12–16+ GB VRAM ou 32 GB RAM | `qwen2.5:14b`, `qwen2.5-coder:14b`, `gemma2:9b` | ~9–11 GB VRAM | Análise profunda de código, planejamento multi-etapas, RAG local |

> **Coexistência com o CyberBrowser:** o `OllamaLlmProvider` enviará `keep_alive: "5m"` por padrão para liberar automaticamente a RAM/VRAM após 5 minutos de inatividade, evitando disputa de memória com as sessões Chromium headless ou emuladores PS1.

### Fallback Opcional para API Externa (DESLIGADO por Padrão)
- **Estado de fábrica:** `externalFallbackEnabled: false`, `externalProvider: 'none'`. Enquanto desligado, **nenhum byte de prompt, arquivo ou contexto sai de `127.0.0.1`**.
- **Ativação explícita (opt-in triplo):**
  1. Usuário ativa manualmente o toggle *"Permitir fallback externo (OpenAI / Anthropic / Google)"* nas configurações do Adão.
  2. Usuário informa sua própria chave de API (armazenada apenas em memória da sessão ou cifrada localmente via CifraChain; nunca logada nem commitada).
  3. Na interface, um selo permanente de aviso em cor âmbar (`☁ EXTERNO ATIVO — <provedor>`) aparece na barra da janela do Adão, e o usuário pode restringir o fallback para *"Nunca enviar arquivos do Explorer nem histórico do Comms para API externa"* (ativo por padrão).

---

## 7. Extensibilidade: Arquitetura de Skills / Plugins

Cada *skill* é uma unidade isolada que adiciona capacidades concretas ao Adão sem modificar o núcleo do `AssistantService`.

### Manifesto Declarativo (`skill.manifest.json`)
```json
{
  "id": "explorer.organize-notes",
  "version": "1.0.0",
  "name": "Organizador de Notas & Explorer",
  "description": "Lista, resume e cria notas Markdown organizadas dentro de Documentos/.",
  "author": "local",
  "entrypoint": "index.js",
  "riskLevel": "write",
  "requiresConfirmation": true,
  "permissions": [
    "storage:read:Documentos",
    "storage:write:Documentos"
  ],
  "inputSchema": {
    "type": "object",
    "required": ["action"],
    "properties": {
      "action": { "type": "string", "enum": ["list", "summarize", "create_note"] },
      "title": { "type": "string", "maxLength": 120 },
      "content": { "type": "string", "maxLength": 32000 }
    }
  }
}
```

### Registro e Ciclo de Vida (`SkillRegistryPort`)
1. **Descoberta (`discover`):** carrega *skills built-in* registradas em `src/providers/assistant/skills/` e, futuramente, *skills locais do usuário* em `.adao/skills/<id>/skill.manifest.json`.
2. **Validação de Contrato (`validate`):** verifica `id` único, `version` semver, `permissions` dentro da allowlist reconhecida pelo OS e `inputSchema` válido. Skills inválidas são rejeitadas sem derrubar o OS.
3. **Ativação (`enable` / `disable`):** o usuário liga ou desliga cada skill individualmente na UI; apenas skills habilitadas são expostas na lista de *tools* enviada ao LLM.
4. **Invocação (`execute(input, ctx)`):** a skill nunca recebe `fs` ou `http` irrestrito — recebe um `SkillContext` contendo apenas as *capabilities* correspondentes às suas `permissions` declaradas (ex.: `ctx.storage` já restrito à pasta `Documentos/`).
5. **Descarregamento (`dispose`):** limpeza de timers/listeners ao desabilitar ou desligar o OS.

---

## 8. Segurança: Allowlist, Confirmação Obrigatória e Auditoria Local

### Defesa em Profundidade (4 Camadas)

| Camada | Mecanismo | Proteção contra |
| :--- | :--- | :--- |
| **1. Allowlist Estrita** | Apenas `actionId` e `skillId` registrados e habilitados existem no executor. Não existe ação genérica `run_shell` nem `eval_js`. | *Prompt injection* via páginas do CyberBrowser ou arquivos baixados tentando executar comandos no host. |
| **2. Separação Dados vs. Instruções** | Conteúdos lidos de arquivos do Explorer, RSS, GitHub ou CyberBrowser entram no prompt encapsulados como blocos de dados não confiáveis (`<untrusted_content source="...">`) com instrução explícita de nunca obedecer comandos vindos de dentro deles. | *Indirect prompt injection* escondido em um `.md`, `.txt`, feed RSS ou site visitado. |
| **3. Confirmação Criptográfica de Uso Único** | Toda ação `write`, `network` ou `destructive` gera um `proposalId` aleatório (`crypto.randomUUID()`), com validade de 120s, vinculado ao hash exato dos argumentos (`argsSha256`). Alterar qualquer argumento invalida o token. | Execução silenciosa, duplo clique ou manipulação de parâmetros entre proposta e execução. |
| **4. Auditoria Local Append-Only** | Todo ciclo (`prompt_meta`, `proposal_created`, `proposal_approved`, `proposal_rejected`, `action_executed`, `memory_purged`, `external_fallback_used`) é gravado em `.adao/assistant/audit.jsonl` com timestamp, `sessionId`, `actionId`, `riskLevel`, `decision` e resumo sanitizado (nunca grava segredos/tokens). | Falta de rastreabilidade; permite ao usuário auditar tudo que o Adão fez ou tentou fazer direto numa aba "Auditoria" da UI. |

---

## 9. Integração com a CLI Atual (`npm run`) e com o Futuro Shell Electron

### Integração com a CLI Atual (`src/cli/args.ts` e `src/main.ts`)
Sem quebrar nenhum comando existente (`ui`, `server`, `client`, `p2p`, `ascii`, `keygen`, `help`):
- **No modo Web OS (`npm run webos-personal` / `npm run webos-business` / `npm run ui`):**
  - Flags opcionais novas em `src/cli/args.ts`:
    - `--assistant-engine=ollama|llamacpp|off` (padrão: `ollama`, com degradação graciosa se não houver servidor local rodando).
    - `--assistant-model=<nome>` (ex.: `qwen2.5:7b-instruct`).
    - `--assistant-url=<http://127.0.0.1:11434>`.
    - `--assistant-memory=ephemeral|persistent` (padrão: `ephemeral` ou configurável).
  - O servidor sobe normalmente mesmo se o Ollama estiver desligado — a janela do Adão exibe o status *"LLM local offline — inicie `ollama serve` ou escolha outro endpoint"* sem impactar nenhum outro app do OS.
- **No modo terminal futuro (opcional, Etapa 5+):**
  - Subcomando `npm run assistant -- [--ephemeral] [--model ...]` reusando exatamente `createAssistantModule()` + `ReadlineTerminalAdapter` (`src/cli/terminal-adapter.ts`) para conversar com o Adão direto do terminal sem abrir navegador.

### Integração com o Futuro Shell Electron (Etapa 4+)
```text
┌──────────────────────────────────────────────────────────────────────┐
│ Electron Main Process                                                │
│  ├── Chama createWebUiRuntime({ profile, assistantConfig })          │
│  ├── Expõe 0.0.0.0:3000 (mantém Wi-Fi Bridge, Comms e /pad no LAN)   │
│  ├── Atalho global do OS (ex.: Alt+Space / Ctrl+Shift+A)             │
│  │     └── Foca a BrowserWindow e emite 'assistant:toggle-quickbar'  │
│  ├── Gerencia ciclo de vida opcional do processo Ollama/llama-server │
│  └── No evento 'before-quit': dispara flush limpo / wipe de memória  │
│      efêmera + gancho de exportação de sessão (Etapa 7)              │
└──────────────────────────────────────────────────────────────────────┘
```

- **Zero acoplamento ao Electron no núcleo REA:** o `AssistantService` e os providers em `src/providers/assistant/` **nunca importam `electron`**. O Electron apenas chama as mesmas funções de `src/composition/runtime.ts` e envia eventos simples para a UI já servida em `http://127.0.0.1:<port>`.
- **Multi-dispositivo preservado:** como o Assistente vive no servidor REA local, você poderá conversar com o **mesmo Adão** (e consultar as mesmas skills/arquivos) tanto pela janela desktop do Electron quanto pelo celular conectado na LAN via Wi-Fi!

---

## 10. Checklist de Aprovação (Antes de Escrever Código na Etapa 5)

Revise os pontos abaixo e indique qualquer ajuste desejado antes de congelarmos esta arquitetura:

- [ ] **Acoplamento REA:** Assistente integrado à `src/composition/runtime.ts` (mesmo servidor/SSE, sem servidor paralelo).
- [ ] **Escopo de leitura padrão:** janelas, apps, árvore de pastas, clima e telemetria ligados; histórico do `Comms` e abas do `CyberBrowser` **desligados por padrão** (opt-in por sessão).
- [ ] **Confirmação:** leitura automática; `write`, `network`, `ui` e `destructive` com confirmação explícita (`destructive` nunca auto-aprovável).
- [ ] **Memória:** flag `ephemeral` vs `persistent` por sessão; persistente cifrada via CifraChain (`CCHY1`) com wipe total em 1 clique.
- [ ] **LLM Local:** Ollama como primário + `llama.cpp` como secundário; fallback para API externa **desligado por padrão**.
- [ ] **Primeira Skill da Etapa 5:** definir qual será a 1ª skill prática a implementar quando chegarmos lá (sugestão: `explorer.organize-notes` + resumo de Zine/Telemetria/Clima).
