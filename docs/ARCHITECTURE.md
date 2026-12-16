# Arquitetura REA + Criptografia P2P CifraChain

Este documento descreve a organização modular do projeto seguindo os princípios arquiteturais de [`morluto/rea`](https://github.com/morluto/rea) (fluxo unidirecional de dependências para dentro, separação rígida entre domínio, contratos, portas, adaptadores e composição) combinados com o modelo criptográfico pós-quântico híbrido do [`CifraChain-cryptFiles`](https://github.com/Hir0-0/CifraChain-cryptFiles).

## 1. Camadas e Fluxo de Dependências

```text
public/              # Interface Web (ヒロ // HIRO): HTML/CSS/JS puro + modais + barra lateral direita
src/
├── domain/          # Entidades puras, UserProfile, ColoredAsciiStickerData, Result<T, E> (ZERO I/O)
├── contracts/       # Protocolo de fio CCNET1 (inclui profile_update e ascii_sticker), parser Telnet/NetTerm
├── ports/           # Interfaces (CryptoProviderPort, AsciiConverterPort, FileStorePort, etc.)
├── providers/       # Implementações concretas isoladas por domínio técnico
│   ├── crypto/      # CifraChain Hybrid PQC (@noble/post-quantum + node:crypto)
│   ├── transport/   # TCP net.Socket, autodetecção NetTerm vs CCNET1, handshake E2EE
│   ├── ascii/       # Conversor de imagem -> ASCII monocromático e figurinhas coloridas RLE (Jimp)
│   ├── storage/     # Persistência segura de arquivos, histórico JSONL e identidade PQC
│   └── web/         # Adaptador HTTP + SSE (HttpUiServer) sem dependências externas
├── application/     # RoomServerService, PeerNodeService, UiSessionController, FileTransferService
├── composition/     # Raiz de composição (injeção de dependências para CLI e Web UI)
├── cli/             # Parser de argumentos e adaptador readline de terminal
└── main.ts          # Entrypoint único (ui | server | client | p2p | ascii | keygen)
```

### Regras de Fronteira (REA)
- **`domain/`** não importa nenhuma outra camada nem bibliotecas de I/O.
- **`contracts/`** parseia dados externos uma única vez na fronteira retornando `Result<T, DomainError>`.
- **`application/`** orquestra casos de uso compartilhados entre CLI e Web UI via portas e eventos estruturados (`NodeUiEvent`), mantendo modais/botões e comandos de terminal 100% sincronizados.
- **`providers/`** encapsulam todas as bibliotecas de terceiros (`@noble/post-quantum`, `jimp`, `node:crypto`, `node:net`, `node:http`, `node:fs`).

### Figurinhas ASCII Coloridas (`ascii_sticker`)
- Imagens PNG, JPG e WEBP (normalizadas via Canvas nativo no navegador) são convertidas em linhas compactas com compressão RLE de cor (`{ fg: "#rrggbb", text }[]`) acompanhadas de `plainText` monocromático.
- O payload trafega integralmente dentro de `EncryptedFrame` (AES-256-GCM + ML-KEM-768 + ECDH P-256).
- Na Web UI, é renderizado em moldura compacta estilo figurinha de WhatsApp; em clientes legados NetTerm/Telnet, o servidor envia automaticamente o fallback `plainText` com terminadores `\r\n`.

## 2. Protocolo Criptográfico CifraChain (`CCNET1`)

Nenhuma primitiva criptográfica é implementada manualmente. Todas as operações usam bibliotecas consolidadas:
- **NIST FIPS 203 (`ML-KEM-768`)** via `@noble/post-quantum/ml-kem.js`
- **NIST FIPS 204 (`ML-DSA-65`)** via `@noble/post-quantum/ml-dsa.js`
- **ECDH P-256**, **HKDF-SHA256**, **AES-256-GCM** e **SHA-256** via `node:crypto` (OpenSSL)

### Handshake Híbrido P2P (Modo Hamachi/LAN e Túnel Cliente-Servidor)
1. **Autodetecção TCP (`detectIncomingProtocol`)**:
   - Se os primeiros bytes começarem com `CCNET1 `, a conexão entra no fluxo E2EE.
   - Se chegarem bytes Telnet IAC (`0xFF`), texto puro ou expirar a janela curta (150 ms), a conexão é tratada como **cliente legado NetTerm/Telnet** com aviso explícito de segurança.
2. **Troca de `HelloFrame`**:
   - Cada nó envia seu `PeerPublicBundle` (`ML-DSA-65`, `ML-KEM-768`, `ECDH P-256`, `fingerprint`) + `nonce` aleatório de 32 bytes, tudo assinado com `ML-DSA-65`.
3. **Encapsulamento Híbrido (`KeyExchangeFrame`)**:
   - O iniciador encapsula com `ML-KEM-768` e deriva o segredo clássico `ECDH P-256`.
   - O IKM combinado (`ssEcdh || ssKem`) + `salt` (16B) + hash canônico do transcript entram no **HKDF-SHA256** (`CifraChain-P2P-Session-ECDH-P256-MLKEM768-v1`), gerando chaves direcionais separadas (`initiatorToResponderKey`, `responderToInitiatorKey`, `confirmKey`) e o **Safety Number** verificável fora de banda.
4. **Transporte Cifrado (`EncryptedFrame`)**:
   - Cada payload JSON (chat, PM, chunk de arquivo, arte ASCII) é cifrado com **AES-256-GCM** usando IV aleatório de 96 bits, contador monotônico `seq` (proteção anti-replay) e AAD vinculado a `sessionId` e `seq`.

### E2EE Estrito via Servidor (`CCHY1`)
Quando dois clientes CLI trocam `/msg <nick> <mensagem>` através de um servidor de sala, o remetente encapsula o conteúdo no formato binário **`CCHY1`** (compatível com a filosofia do `CifraChain-cryptFiles`: `ECDH P-256 efêmero + ML-KEM-768 + HKDF-SHA256 + AES-256-GCM`) e assina o envelope com `ML-DSA-65`. O servidor apenas encaminha o bloco opaco e não consegue ler o conteúdo.
