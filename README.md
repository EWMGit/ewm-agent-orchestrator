# EWM Agent Orchestrator

Piattaforma autonoma multi-agente H24/7 (sola lettura) per analizzare codebase e progetti con modelli open source locali (**Gemma 4 26B A4B MoE** via Ollama), progettata per girare su server Hetzner (`Intel i7-7700`, 62 GB RAM, Coolify) dentro un cap rigido di risorse.

## Architettura
- **3 container isolati (`docker-compose.yml`):**
  - `ollama` — cap **34 GB RAM** (`memswap_limit: 34g`: pesi + copia CPU_REPACK 16,3 GB + cache prompt di llama-server fino a 8 GB), `cpus: 4.0`, `cpu_shares: 256`, `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_KV_CACHE_TYPE=q8_0`, rete interna privata.
  - `postgres` (`pgvector:pg16`) — cap **1 GB RAM**, completamente separato dal Supabase di EWM.
  - `orchestrator` (Node 24 TS + React/Vite) — cap **1.5 GB RAM**, unica interfaccia esposta via HTTPS Coolify (`agents.ecowastemanagement.it`).
- **Ciclo 1 → 2 → 3 → 4 → 5:** `Sicurezza` → `Flussi` → `Costi` → `Bug` → `Verificatore` (gate anti-falsi positivi con memoria dei falsi positivi archiviati; verifica solo dalla gravità impostata in `verify_min_severity`, default medium).
- **Ottimizzazioni CPU-only (`i7-7700`):**
  - *SQL Schema & RLS Compactor* deterministico (compila tutte le migration SQL in ordine cronologico).
  - *Vertical Slice* per dominio + *AST Chunker* per mega-file TypeScript/React: ogni file lungo e diviso ai confini di funzioni/metodi/JSX e ogni segmento finisce in un'unita dimensionata sul budget del Context Pack (nessun file saltato in silenzio).
  - *Esclusioni di default* (`docs/`, `_demo*`, `ios/`, `android/`, mock/fixture, JSON di dati; restano `package.json`, `tsconfig*.json`, `vercel.json`…). Si aggiungono i glob di `exclude_globs` della missione; `use_default_excludes: false` le disattiva.
  - *Copertura per agente*: ogni specialista analizza una sola volta il contenuto attuale di un'unita; il codice invariato viene rianalizzato solo dopo `rescan_unchanged_days` giorni (default 30, 0 = mai). Senza lavoro in sospeso l'orchestrator resta fermo e non chiama il Planner.
  - *Falsi positivi con memoria del codice*: un finding archiviato come falso positivo/ignorato torna in verifica se viene ri-segnalato e la funzione che lo contiene e cambiata.
  - *Export per l'AI di frontiera*: l'export Markdown/JSON dei verificati allega la funzione intera e i chiamanti (blast radius) dei finding piu gravi.
  - Profilo dinamico Giorno/Notte (2 thread di giorno / 4 di notte, cooldown, soglia loadavg e pausa immediata via `AbortController`).

## Deploy su Coolify (Hetzner)
1. Crea un repository privato (es. `EWMGit/ewm-agent-orchestrator`) e fai push di questa cartella.
2. Su Coolify → **New Resource → Docker Compose** puntato al repo.
3. Imposta le variabili d'ambiente da `.env.example`:
   - `SESSION_SECRET` (`openssl rand -hex 32`). Cifra anche il segreto del 2FA: se lo cambi, il 2FA va riconfigurato (accedi con un codice di recupero).
   - `POSTGRES_PASSWORD`
   - `ADMIN_EMAIL` e `ADMIN_PASSWORD`
   - `GIT_READONLY_TOKEN` (GitHub Fine-Grained PAT con **solo** `Contents: Read-only` su `EWMGit/piattaforma-EWM`)
   - `START_PAUSED=true` (consigliato al primo avvio finché non scarichi Gemma 4)
4. Assegna il dominio HTTPS (es. `https://agents.ecowastemanagement.it`) al solo servizio **`orchestrator`** (porta `3000`). Non esporre `ollama` né `postgres`.
5. Dopo il deploy, scarica Gemma 4 26B A4B nel container Ollama dal terminale Coolify:
   ```bash
   OLLAMA_C=$(docker ps --format "{{.Names}}" | grep ollama | head -n1)
   docker exec -it "$OLLAMA_C" ollama pull gemma4:26b
   ```
6. Verifica che Docker abbia applicato i cap RAM/CPU sul container Ollama:
   ```bash
   docker inspect "$OLLAMA_C" --format 'Memory: {{.HostConfig.Memory}}, Swap: {{.HostConfig.MemorySwap}}, NanoCpus: {{.HostConfig.NanoCpus}}, CpuShares: {{.HostConfig.CpuShares}}'
   ```
7. Apri la Dashboard (`https://agents.ecowastemanagement.it`), fai login, verifica dalla Control Room che Ollama risulti **Online**, premi **Run 1 Step** per misurare i `tok/s` reali e poi **Riprendi H24**.

## Sicurezza dell'accesso
- **Verifica in due passaggi (TOTP)**: si attiva da *Sicurezza* con password → QR (o link per Password di iOS) → codice. Vengono mostrati 10 codici di recupero monouso.
- **Sessioni a scadenza**: lato server, si chiudono dopo `SESSION_IDLE_MINUTES` di inattività (240) e comunque dopo `SESSION_MAX_HOURS` (12).
- **Dispositivi fidati**: con il 2FA attivo, al login spunta *Ricorda questo dispositivo*. Restano collegati se usati almeno ogni `TRUSTED_DEVICE_IDLE_DAYS` (30), fino a `TRUSTED_DEVICE_MAX_DAYS` (180). Si revocano da *Sicurezza*.
- **Accesso di emergenza** (telefono e codici persi), dal terminale Coolify del container `orchestrator`:
  ```bash
  node server/dist/scripts/reset-2fa.js admin@ecowastemanagement.it
  ```
  Disattiva il 2FA e chiude tutte le sessioni di quell'utente; poi riattivalo subito.
