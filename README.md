# NetTerm CifraChain Chat (BBS TCP + P2P Pós-Quântico)

Aplicação de sala de chat TCP estilo **BBS / NetTerm** com **criptografia peer-to-peer (P2P) pós-quântica híbrida**, estruturada segundo a abordagem modular **REA** ([`morluto/rea`](https://github.com/morluto/rea)) e alinhada à filosofia de segurança do [**CifraChain**](https://github.com/Hir0-0/CifraChain-cryptFiles).

> Os recursos originais do repositório (`NettermChatRoom/` com o executável do NetTerm, `font/` e `nodejs-tcp-chat-server-master/`) foram mantidos intactos.

---

## Principais Recursos

- **Arquitetura Modular REA:** separação estrita em `domain/`, `contracts/`, `ports/`, `providers/`, `application/`, `composition/` e `cli/`, com validação de fronteira baseada em `Result<T, DomainError>`.
- **Compatibilidade Real com NetTerm / Telnet:** autodetecção de protocolo na conexão TCP (limpeza de sequências Telnet IAC `0xFF`, eco de caracteres, backspace, delimitadores `\r\n`, aviso explícito de modo legado sem E2EE).
- **Dois Modos de Rede:**
  - **Servidor / Cliente TCP (`server` / `client`):** sala multiusuário em porta configurável (padrão `4040`), aceitando clientes CLI E2EE e clientes legados NetTerm na mesma sala, com mensagens privadas `/msg` entre clientes CLI protegidas de ponta a ponta por envelopes **CifraChain `CCHY1`** ilegíveis pelo servidor.
  - **Modo Hamachi / P2P Direto (`p2p`):** **sem servidor central** — cada nó abre sua própria porta TCP e conecta diretamente a outros peers na rede virtual (Hamachi `25.x.x.x`, WireGuard, Tailscale ou LAN) via IP:porta.
- **Criptografia P2P Pós-Quântica Híbrida (CifraChain):**
  - Somente bibliotecas consolidadas: **`@noble/post-quantum`** (**NIST FIPS 203 ML-KEM-768** + **NIST FIPS 204 ML-DSA-65**) e **`node:crypto`** (**ECDH P-256**, **HKDF-SHA256**, **AES-256-GCM**, **SHA-256**).
  - Proteção anti-replay por sequência monotônica + AAD autenticado.
  - Comando `/crypto` para inspecionar cifra ativa, fingerprints, Safety Number e verificar pares (`/crypto verify <nick>`).
- **Transferência de Arquivos E2EE + Conversor de Imagem para ASCII:**
  - Envio em blocos cifrados com barra de progresso no terminal, verificação de integridade **SHA-256** e salvamento seguro em `./downloads/`.
  - Imagens recebidas (PNG/JPG/BMP/GIF) são salvas no arquivo original **e convertidas automaticamente em arte ASCII** ajustada à largura do terminal.
  - Conversão local ou transmissão direta via `/ascii` e `/ascii-send` nos modos `standard`, `detailed`, `blocks` e `compact`.

---

## Estrutura de Pastas (Abordagem REA)

```text
NettermChatRoomWorld/
├── src/
│   ├── domain/          # Tipos puros, Result<T, E> e invariantes
│   ├── contracts/       # Protocolo CCNET1 e parser de stream NetTerm/Telnet
│   ├── ports/           # Contratos/interfaces (inversão de dependência)
│   ├── providers/
│   │   ├── crypto/      # CifraChain Hybrid PQC (ML-KEM-768 + ML-DSA-65 + ECDH + AES-256-GCM)
│   │   ├── transport/   # Transporte TCP, autodetecção legado vs E2EE e handshake
│   │   ├── ascii/       # Conversor de imagens -> ASCII (Jimp)
│   │   └── storage/     # Arquivos recebidos, histórico JSONL e chaves PQC
│   ├── application/     # RoomServerService, PeerNodeService, FileTransferService, CommandParser
│   ├── composition/     # Raiz de composição (wiring de dependências)
│   ├── cli/             # CLI e adaptador readline
│   └── main.ts          # Entrypoint
├── tests/               # Testes unitários e E2E (Vitest)
├── scripts/             # Utilitário gerador de imagem de exemplo
├── docs/                # Documentação arquitetural (docs/ARCHITECTURE.md)
└── NettermChatRoom/     # Cliente NetTerm legado preservado
```

---

## Instalação

Pré-requisito: **Node.js 20+** (testado em Node 22).

```bash
npm install
npm run build
npm test
```

---

## 1. Rodar no Modo Servidor TCP + Cliente CLI E2EE

### Iniciar o servidor (porta configurável, padrão `4040`)
```bash
npm run server -- --port 4040 --room "Sala NetTerm CifraChain"
```

> Para bloquear clientes legados sem E2EE, adicione `--strict-e2ee`:
> ```bash
> npm run server -- --port 4040 --strict-e2ee
> ```

### Conectar clientes E2EE em outros terminais
```bash
# Terminal 1
npm run client -- --host 127.0.0.1 --port 4040 --nick alice

# Terminal 2
npm run client -- --host 127.0.0.1 --port 4040 --nick bob
```

Para manter uma identidade criptográfica fixa entre sessões (mesmo fingerprint):
```bash
npm run keygen -- --out .netterm-chat/alice.json
npm run client -- --host 127.0.0.1 --port 4040 --nick alice --identity .netterm-chat/alice.json
```

---

## 2. Conectar via NetTerm (ou `telnet` / `nc`)

1. Suba o servidor TCP normalmente (`npm run server -- --port 4040`).
2. Abra o **NetTerm** (`NettermChatRoom/netterm.exe` no Windows) ou use `telnet`:
   - **Host / IP:** `127.0.0.1` (ou o IP da máquina na LAN/Hamachi)
   - **Porta:** `4040`
   - **Protocolo:** Telnet / Raw TCP
3. Exemplo via terminal Linux/macOS:
   ```bash
   telnet 127.0.0.1 4040
   # ou
   nc 127.0.0.1 4040
   ```
4. O servidor detecta automaticamente que é um cliente legado e exibe o banner BBS com aviso explícito:
   `[!] MODO LEGADO NETTERM (TEXTO PLANO): Cliente sem suporte E2EE CifraChain`.
   Os demais usuários E2EE da sala também recebem aviso de que há um cliente legado presente e são orientados a usar `/msg <nick-e2ee>` para mensagens estritamente cifradas (`CCHY1`).

---

## 3. Modo Hamachi / P2P Direto (Sem Servidor Central)

Ideal para duas ou mais máquinas conectadas na mesma rede virtual **LogMeIn Hamachi** (`25.x.x.x`), **Tailscale**, **WireGuard** ou **LAN local**, sem depender de servidor público:

1. **Na Máquina A** (suponha IP Hamachi `25.10.20.30`):
   ```bash
   npm run p2p -- --host 0.0.0.0 --port 4040 --nick alice
   ```
2. **Na Máquina B** (conectando diretamente ao IP Hamachi da Máquina A):
   ```bash
   npm run p2p -- --host 0.0.0.0 --port 4041 --nick bob --peer 25.10.20.30:4040
   ```
   Ou inicie o nó B sem `--peer` e conecte dinamicamente pelo chat:
   ```text
   /connect 25.10.20.30:4040
   ```
3. **Verificação contra MITM:** ambos os peers executam `/crypto`, conferem o **Safety Number** exibido e confirmam com:
   ```text
   /crypto verify alice
   ```

> **Teste local em dois terminais na mesma máquina:** use `127.0.0.1:4040` no lugar do IP Hamachi.

---

## 4. Testar Envio de Arquivos E2EE e Imagens em ASCII

### Gerar uma imagem de teste rápida
```bash
npm run demo:sample-image
```
Isso cria `assets/sample-bbs.png`.

### Converter imagem local para ASCII direto pela CLI
```bash
npm run ascii -- assets/sample-bbs.png --width 64 --mode standard
npm run ascii -- assets/sample-bbs.png --width 48 --compact
npm run ascii -- assets/sample-bbs.png --width 64 --mode blocks --color
```

### Dentro do chat (modo `client` ou `p2p`)
```text
# Visualizar localmente em ASCII
/ascii assets/sample-bbs.png 60 standard
/ascii assets/sample-bbs.png 44 compact

# Converter e transmitir a arte ASCII diretamente na sala/peers
/ascii-send assets/sample-bbs.png 60 blocks

# Enviar arquivo original cifrado E2EE (com progresso + SHA-256 + auto-ASCII no destino)
/send assets/sample-bbs.png
/send assets/sample-bbs.png alice
```
Ao receber uma imagem via `/send`, o destinatário:
1. Verifica a integridade completa via **SHA-256**.
2. Salva o arquivo original em `./downloads/` (ou pasta definida em `--downloads`).
3. Renderiza automaticamente a pré-visualização em **arte ASCII** no console.

---

## Comandos de Terminal

| Comando | Descrição |
| --- | --- |
| `/help` (`/ajuda`) | Exibe a lista de comandos disponíveis |
| `/nick <apelido>` | Altera seu apelido |
| `/users` (`/peers`) | Lista usuários/peers conectados, fingerprints e status E2EE |
| `/msg <nick> <texto>` | Envia mensagem privada (usa envelope E2EE `CCHY1` entre clientes CLI) |
| `/send <arquivo> [nick]` | Envia arquivo cifrado E2EE em blocos com verificação SHA-256 e progresso |
| `/ascii <img.> [larg] [modo]` | Converte imagem local para ASCII (`standard`, `detailed`, `blocks`, `compact`) |
| `/ascii-send <img.> [larg] [modo]` | Converte e envia arte ASCII para a sala/peers |
| `/crypto` | Inspeciona algoritmo ativo, fingerprints, Safety Number e contadores TX/RX |
| `/crypto verify <nick>` | Marca o fingerprint de um peer como verificado |
| `/connect <ip>:<porta>` | (Modo P2P/Hamachi) Conecta diretamente a outro peer |
| `/history [n]` | Exibe as últimas `n` mensagens do histórico local |
| `/color <cor>` | Altera cor do nick (`cyan`, `green`, `yellow`, `magenta`, `blue`, `red`, `white`) |
| `/clear` | Limpa a tela do terminal |
| `/quit` | Encerra a sessão |

---

## Verificação e Testes

```bash
npm run typecheck   # Checagem estrita de tipos TypeScript
npm test            # Suite Vitest (criptografia PQC, Telnet/NetTerm, ASCII e E2E TCP/P2P)
npm run build       # Compilação para dist/
```

Detalhes adicionais da arquitetura em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
